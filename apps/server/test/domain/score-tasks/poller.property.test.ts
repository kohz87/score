import fc from 'fast-check'
import { afterEach, expect, test } from 'vitest'
import { deriveBriefEvents } from '../../../src/domain/brief-events.ts'
import { createTask, moveTask, patchTask } from '../../../src/domain/score-tasks/store.ts'
import { HttpError } from '../../../src/errors.ts'
import { LiveTasks } from '../../../src/hermes/live/tasks.ts'
import { createIngest } from '../../../src/hub/ingest.ts'
import { migrate } from '../../../src/db/index.ts'
import { FakeBoard } from '../../fixtures/kanban/fake-board.ts'
import { dir, migrationDir, open } from '../../db-helpers.ts'
import { withFlag } from '../../helpers/kanban-attempts-seed.ts'
import { join } from 'node:path'
import { mkdtempSync } from 'node:fs'
import { at, person, wipe } from './helpers.ts'

// R5-4d: Hermes' poller runs over random boards while Score writes its own tasks.

afterEach(() => withFlag(false))

const i = fc.nat({ max: 4 })
const op = fc.oneof(
  fc.record({ do: fc.constant('board-add' as const), i, alike: fc.boolean() }),
  fc.record({
    do: fc.constantFrom('board-claim' as const, 'board-remove' as const, 'board-title' as const),
    i,
  }),
  fc.record({ do: fc.constant('score-add' as const), wanted: fc.boolean(), after: fc.boolean() }),
  fc.record({
    do: fc.constant('score-move' as const),
    i,
    move: fc.constantFrom(
      'start' as const,
      'block' as const,
      'complete' as const,
      'archive' as const,
    ),
  }),
  fc.record({ do: fc.constant('score-title' as const), i }),
)

test.each([false, true])(
  'attempts %s: no Score task is changed, stamped or removed by a poll, and no Hermes task by Score',
  async (attempts) => {
    withFlag(attempts)
    const db = open()
    migrate(db, migrationDir)
    const ingest = createIngest(db, { deriveEvents: deriveBriefEvents })
    let n = 0
    let boards = 0
    let removed = 0
    try {
      await fc.assert(
        fc.asyncProperty(fc.array(op, { minLength: 5, maxLength: 18 }), async (ops) => {
          db.tx((sqlite) => wipe(sqlite))
          const home = mkdtempSync(join(dir, `board-${boards++}-`))
          const board = new FakeBoard(join(home, 'kanban.db'))
          board.clock += boards * 100_000
          const live = new LiveTasks(db, ingest, home)
          const score: string[] = []
          const hermes: string[] = []
          const picture = (own: boolean) =>
            JSON.stringify(
              db.sqlite
                .prepare(
                  `SELECT * FROM task_projections WHERE id ${own ? '' : 'NOT'} GLOB 'st_*' ORDER BY id`,
                )
                .all(),
            )
          const rows = () =>
            JSON.stringify([
              db.sqlite.prepare('SELECT * FROM score_tasks ORDER BY n').all(),
              db.sqlite.prepare('SELECT * FROM score_task_links').all(),
              db.sqlite.prepare('SELECT * FROM score_task_activity').all(),
            ])
          try {
            for (const [step, o] of ops.entries()) {
              board.tick(5)
              if (o.do !== 'score-add' && o.do !== 'score-move' && o.do !== 'score-title') {
                const id = hermes[o.i % (hermes.length || 1)]
                if (o.do === 'board-add') {
                  // A board that uses the id of a Score task, or one that looks like it. With attempts on only the second:
                  // `restamp` (`hermes/live/tasks.ts`) would stamp the first. Hermes itself makes only `t_…` ids.
                  const same = attempts ? undefined : score[o.i % (score.length || 1)]
                  const alike = same ?? `st_${n++}`
                  const next = o.alike && !hermes.includes(alike) ? alike : `t_${n++}`
                  board.task(next)
                  hermes.push(next)
                } else if (id && o.do === 'board-claim') board.claim(id)
                else if (id && o.do === 'board-title')
                  board.db.prepare('UPDATE tasks SET title = ? WHERE id = ?').run(`New ${step}`, id)
                else if (id) {
                  board.db.prepare('DELETE FROM tasks WHERE id = ?').run(id)
                  hermes.splice(hermes.indexOf(id), 1)
                  removed++
                }
                const before = [picture(true), rows()]
                await live.poll()
                expect([picture(true), rows()]).toEqual(before)
                const shown = db.sqlite
                  .prepare("SELECT id FROM task_projections WHERE id NOT GLOB 'st_*' ORDER BY id")
                  .all()
                  .map((row) => row['id'])
                expect(shown).toEqual(hermes.filter((task) => task.startsWith('t_')).sort())
              } else {
                const before = picture(false)
                await ingest.submit({
                  source: 'score-tasks',
                  identity: `s${n++}`,
                  apply({ sqlite }) {
                    if (o.do === 'score-add') {
                      const dependsOn = o.after ? score.slice(-1) : []
                      try {
                        const made = createTask(sqlite, { ...person, title: 'Own', wanted: o.wanted, dependsOn }, at(step)) // prettier-ignore
                        score.push(made.task.id)
                        return made.drafts
                      } catch (error) {
                        if (error instanceof HttpError) return []
                        throw error
                      }
                    }
                    const id = score['i' in o ? o.i % (score.length || 1) : 0]
                    if (!id) return []
                    try {
                      return o.do === 'score-move'
                        ? moveTask(sqlite, id, o.move, at(step)).drafts
                        : patchTask(sqlite, id, { title: `Own ${step}` }, at(step)).drafts
                    } catch (error) {
                      if (error instanceof HttpError) return []
                      throw error
                    }
                  },
                })
                expect(picture(false)).toBe(before)
              }
            }
            const stamped = db.sqlite
              .prepare(
                "SELECT count(*) AS n FROM task_projections WHERE id GLOB 'st_*' AND (history_id IS NOT NULL OR incarnation IS NOT NULL)",
              )
              .get()
            expect(stamped).toEqual({ n: 0 })
          } finally {
            await live.close()
            board.db.close()
          }
        }),
        { numRuns: 25 },
      )
    } finally {
      await ingest.close()
    }
    expect(removed).toBeGreaterThan(5)
  },
)
