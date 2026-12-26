import {
  AppTaskSchema,
  cardLine,
  NEED_BUTTONS,
  needButton,
  placeOf,
  TASK_NEEDS,
  taskNeedsPerson,
} from '@score/contract'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import { hasBegun } from '../../src/domain/score-tasks/start.ts'
import { ASKS_START } from '../../src/domain/score-tasks/needs.ts'
import { listTasks, project } from '../../src/domain/score-tasks/rows.ts'
import { openingToRead } from '../../src/domain/score-tasks/waiting.ts'
import { projectedTasks, projectTask, summaryDetail } from '../../src/domain/tasks.ts'
import { startCard } from '../../src/phone/api/start-card.ts'
import { needIdOf, tasksThatWait, taskView } from '../../src/phone/api/task-view.ts'
import { showsAll } from '../../src/telegram/approval-text.ts'
import { taskWorld, type TaskWorld } from '../score/tasks-at-work-helpers.ts'

// Decisions 230 and 232: the phone and the web say the same of a task, whatever state it is in: where it stands, what it needs and
// what can be done about it. The web's half is `listTasks` (`GET /api/tasks`) read by the contract's rules, which the page uses.

const STATES = ['todo', 'ready', 'scheduled', 'running', 'review', 'blocked', 'done', 'archived']
const NEEDS = [null, ...TASK_NEEDS.filter((kind) => !['start', 'late'].includes(kind))]
const openingFor = (w: TaskWorld): Parameters<typeof startCard>[3] => ({
  openingFor: (sqlite, id) =>
    hasBegun(w.task(id)) ? {} : { opening: openingToRead(sqlite, w.task(id), true) },
  showsAll,
})
/** What starts a task that nobody has read is on neither of them, but for the Start below its whole text. */
const UNREAD_STARTS = ['unblock', 'give', 'answer', 'request_changes']
const State = fc.record({
  ...{ status: fc.constantFrom(...STATES), asks: fc.constantFrom(null, ...ASKS_START) },
  ...{ need: fc.constantFrom(...NEEDS), giver: fc.boolean(), waits: fc.boolean() },
  ...{ late: fc.boolean(), fresh: fc.boolean(), origin: fc.constantFrom('person', 'agent') },
  note: fc.constantFrom(null, 'What it found.', '   '),
  choices: fc.constantFrom(null, '["Red","Blue"]'),
})

test('column, need, choices and what waits are the same on the phone and on the web, for any task', async () => {
  const w = taskWorld()
  const { sqlite } = w.db
  const { id } = w.create({ wanted: false })
  const met = { waits: 0, rests: 0, starts: 0, refused: 0, unread: 0 }
  fc.assert(
    fc.property(State, (state) => {
      const now = w.tick()
      try {
        w.db.tx((tx) => {
          tx.prepare(
            `UPDATE score_tasks SET status = ?, asks_start = ?, need = ?, asks_giver = ?, waits = ?, late_at = ?, note = ?, choices = ?,
               origin = ?, result_new = ?, completed_at = iif(?1 = 'done', ?11, NULL), wanted = iif(?2 IS NULL, wanted, 0) WHERE id = ?12`,
          ).run(state.status, state.asks, state.need, Number(state.giver), Number(state.waits), state.late ? now : null, state.note, state.choices, state.origin, Number(state.fresh), now, id) // prettier-ignore
          project(tx, id, now)
        })
      } catch (error) {
        // The table itself refuses this one.
        if (!/constraint/i.test(String(error))) throw error
        met.refused += 1
        return
      }
      const web = listTasks(sqlite, {}, now).find((task) => task.id === id)
      const waiting = tasksThatWait(sqlite, Date.parse(now))
      if (!web) return void expect(waiting).toEqual([])
      const own = projectedTasks(sqlite, Date.parse(now), [id])[0]!
      const phone = AppTaskSchema.parse(taskView(sqlite, own))
      expect(phone.column).toBe(placeOf(web))
      expect(phone.need?.kind).toBe(web.need?.kind)
      expect(phone.need?.why).toBe(web.need?.why)
      expect(phone.need?.choices).toEqual(web.need?.choices)
      const asksStart = web.need?.kind === 'start' || web.need?.kind === 'late'
      const unread = web.readFirst === true && !asksStart
      met.unread += Number(unread && web.need !== undefined)
      expect(phone.need?.buttons ?? []).toEqual(
        web.need
          ? NEED_BUTTONS[web.need.kind].filter((action) => !unread || !UNREAD_STARTS.includes(action)).map((action) => ({ action, label: needButton(web.need!.kind, action) })) // prettier-ignore
          : [],
      )
      expect(phone.said ?? '').toBe(cardLine(web))
      const needs = taskNeedsPerson(web)
      expect(waiting.map((one) => needIdOf(sqlite, one))).toEqual(
        needs ? [needIdOf(sqlite, web)] : [],
      )
      // Whatever waits stands under “Needs you”, says so in words, and nothing else does.
      expect(phone.column === 'needs_you').toBe(needs)
      if (needs) expect(phone.note).toBeTruthy()
      met[needs ? 'waits' : 'rests'] += 1
      const card = startCard(sqlite, own, true, openingFor(w))
      if (asksStart && !hasBegun(w.task(id))) {
        expect(card!.onlyInScore).toBeNull()
        met.starts += 1
      } else expect(card).toBeNull()
    }),
    { numRuns: 4_000 },
  )
  expect(
    Math.min(met.waits, met.rests, met.starts, met.unread),
    JSON.stringify(met),
  ).toBeGreaterThan(40)
  await w.close()
}, 60_000)

test('an old task of Hermes that is blocked waits on the phone too, and one in review doesn’t', async () => {
  const w = taskWorld()
  const at = w.tick()
  const old = (id: string, column: 'working' | 'in_review', isBlocked: boolean) =>
    summaryDetail({
      ...{ id, key: id, title: id, column, hermesStatus: isBlocked ? 'blocked' : 'review' },
      ...{ assignee: 'builder', reviewer: null, roomId: null, progress: null, elapsedSec: null },
      badge: isBlocked ? { kind: 'blocked', label: 'Blocked' } : null,
      ...{ note: null, updatedAt: at },
    })
  w.db.tx((tx) => {
    projectTask(tx, old('t_1', 'working', true))
    projectTask(tx, old('t_2', 'in_review', false))
  })
  const { sqlite } = w.db
  const views = projectedTasks(sqlite, Date.parse(at)).map((task) => taskView(sqlite, task))
  expect(views.map(({ id, column, note }) => [id, column, note])).toEqual([
    ['t_1', 'needs_you', 'Blocked'],
    ['t_2', 'doing', 'In review'],
  ])
  expect(tasksThatWait(sqlite, Date.parse(at)).map(({ id }) => id)).toEqual(['t_1'])
  await w.close()
})
