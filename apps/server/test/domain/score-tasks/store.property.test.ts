import fc from 'fast-check'
import type { DatabaseSync } from 'node:sqlite'
import { expect, test } from 'vitest'
import type { ScoreDb } from '../../../src/db/index.ts'
import { migrate } from '../../../src/db/index.ts'
import { taskAction } from '../../../src/domain/score-tasks/actions.ts'
import { getTask, readTaskRow, type TaskRow } from '../../../src/domain/score-tasks/rows.ts'
import { TASK_MOVES } from '../../../src/domain/score-tasks/states.ts'
import { comeDue, dueTasks, startNow } from '../../../src/domain/score-tasks/start.ts'
import {
  commentTask,
  createTask,
  moveTask,
  noteWork,
  patchTask,
  unwantTask,
  type TaskWrite,
} from '../../../src/domain/score-tasks/store.ts'
import { readProjectedTask, taskSummary } from '../../../src/domain/tasks.ts'
import { HttpError } from '../../../src/errors.ts'
import type { DomainEventDraft } from '../../../src/hub/ingest.ts'
import { migrationDir, open } from '../../db-helpers.ts'
import { at, person, wipe } from './helpers.ts'

// R5-4a, R5-4c and the rules on `ready`: random creates, links, moves, patches and pauses.

const index = fc.nat({ max: 7 })
const agent = fc.constantFrom('builder', 'reviewer')
const op = fc.oneof(
  fc.record({
    do: fc.constant('create' as const),
    wanted: fc.boolean(),
    assignee: fc.option(agent, { nil: undefined }),
    origin: fc.constantFrom('person' as const, 'agent' as const, 'plan' as const),
    parents: fc.uniqueArray(index, { maxLength: 3 }),
    body: fc.constantFrom('', 'Do it', '- [x] one\n- [ ] two'),
  }),
  fc.record({ do: fc.constant('move' as const), i: index, move: fc.constantFrom(...TASK_MOVES) }),
  // Often enough that done tasks with dependants are opened again.
  fc.record({
    do: fc.constant('move' as const),
    i: index,
    move: fc.constantFrom('complete' as const, 'reopen' as const, 'restart' as const),
  }),
  // The way work really goes, so that many tasks are run and finished.
  fc.record({
    do: fc.constant('move' as const),
    i: index,
    move: fc.constantFrom('start' as const, 'begin' as const, 'finish' as const),
  }),
  fc.record({
    do: fc.constant('action' as const),
    i: index,
    action: fc.constantFrom('schedule' as const, 'unblock' as const, 'complete' as const),
  }),
  fc.record({ do: fc.constant('links' as const), i: index, parents: fc.uniqueArray(index) }),
  fc.record({ do: fc.constant('assign' as const), i: index, assignee: agent }),
  // Decision 229: a time, other tasks by either rule, now, or by the person; and the time that comes.
  fc.record({
    do: fc.constant('when' as const),
    i: index,
    kind: fc.constantFrom('wait' as const, 'wait' as const, 'now' as const, 'myself' as const),
    inSeconds: fc.option(fc.integer({ min: 1, max: 12 }), { nil: undefined }),
    parents: fc.uniqueArray(index, { maxLength: 2 }),
    rule: fc.constantFrom('done' as const, 'ended' as const),
  }),
  fc.record({ do: fc.constant('due' as const), late: fc.boolean() }),
  fc.record({ do: fc.constant('now' as const), i: index }),
  fc.record({
    do: fc.constantFrom('unwant' as const, 'comment' as const, 'run' as const),
    i: index,
  }),
)
type Op = typeof op extends fc.Arbitrary<infer T> ? T : never

const rowsOf = (sqlite: DatabaseSync): TaskRow[] =>
  (sqlite.prepare('SELECT id FROM score_tasks ORDER BY n').all() as { id: string }[]).map(
    ({ id }) => readTaskRow(sqlite, id)!,
  )
const linksOf = (sqlite: DatabaseSync) =>
  sqlite.prepare('SELECT task_id, depends_on FROM score_task_links').all() as {
    task_id: string
    depends_on: string
  }[]

function check(sqlite: DatabaseSync, now: string, asked: ReadonlySet<string>): void {
  const rows = rowsOf(sqlite)
  const links = linksOf(sqlite)
  const byId = new Map(rows.map((row) => [row.id, row]))
  const parents = (id: string) => links.filter((l) => l.task_id === id).map((l) => l.depends_on)
  expect(new Set(rows.map((row) => row.n)).size).toBe(rows.length)
  for (const row of rows) {
    const picture = readProjectedTask(sqlite, row.id)!
    // Only the clock of a running task goes on between writes.
    const clock = row.status === 'running' ? { elapsedSec: null } : {}
    expect({ ...picture, ...clock }).toEqual({ ...getTask(sqlite, row.id, now)!, ...clock })
    const { hermesStatus: status } = picture
    expect([status, picture.title, picture.assignee, picture.note, picture.completedAt]).toEqual([
      row.status,
      row.title,
      row.assignee,
      row.note,
      row.completed_at,
    ])
    expect(new Set(picture.dependsOn)).toEqual(new Set(parents(row.id)))
    expect(new Set(picture.blocks)).toEqual(
      new Set(links.filter((l) => l.depends_on === row.id).map((l) => l.task_id)),
    )
    const stored = sqlite
      .prepare('SELECT revision, incarnation, history_id FROM task_projections WHERE id = ?')
      .get(row.id)
    expect(stored).toEqual({ revision: row.revision, incarnation: null, history_id: null })

    if (row.wanted) expect(row.assignee).not.toBeNull()
    if (row.status === 'running') expect(row.assignee).not.toBeNull()
    const waits =
      row.start_at !== null ||
      parents(row.id).some(
        (id) => byId.get(id)![row.start_rule === 'ended' ? 'ended_at' : 'completed_at'] === null,
      )
    if (row.start_at !== null) expect(['todo', 'scheduled', 'blocked']).toContain(row.status)
    if (row.status === 'ready') expect([row.wanted, waits]).toEqual([true, false])
    if (row.status === 'todo') expect(row.wanted && !waits).toBe(false)
    if (row.status === 'ready' || row.status === 'running') expect(asked.has(row.id)).toBe(true)

    const up = new Set(parents(row.id))
    for (const id of up) for (const next of parents(id)) up.add(next)
    expect(up.has(row.id), 'a circle').toBe(false)
  }
}

const after229 = (now: string, seconds: number) =>
  new Date(Date.parse(now) + seconds * 1000).toISOString()

function step(
  sqlite: DatabaseSync,
  o: Op,
  ids: string[],
  asked: Set<string>,
  now: string,
): TaskWrite | { drafts: DomainEventDraft[] } | undefined {
  const pick = (i: number) => ids[i % ids.length]!
  if (o.do === 'create') {
    const made = createTask(
      sqlite,
      {
        ...person,
        title: `Task ${ids.length}`,
        body: o.body,
        assignee: o.assignee,
        origin: o.origin,
        wanted: o.wanted,
        dependsOn: ids.length ? o.parents.map(pick) : [],
      },
      now,
    )
    ids.push(made.task.id)
    if (o.wanted) asked.add(made.task.id)
    return made
  }
  if (!ids.length) return undefined
  if (o.do === 'due') {
    // One after the other, as the runner does; each is a write of its own.
    const time = after229(now, o.late ? 13 * 3600 : 0)
    const [first] = dueTasks(sqlite, time)
    return first === undefined ? undefined : { drafts: comeDue(sqlite, first, time) }
  }
  const id = pick(o.i)
  switch (o.do) {
    case 'move': {
      const work = { jobId: 'job', messageId: 'message' }
      const moved = moveTask(sqlite, id, o.move, now, o.move === 'begin' ? { work } : {})
      if (['start', 'unblock', 'request_changes', 'restart'].includes(o.move)) asked.add(id)
      if (o.move === 'reopen') asked.delete(id)
      return moved
    }
    case 'action': {
      const parked = readTaskRow(sqlite, id)!.status === 'scheduled'
      const done = taskAction(sqlite, { taskId: id, action: o.action }, now)
      if (o.action === 'unblock' && !parked) asked.add(id)
      return done
    }
    case 'links':
      return patchTask(sqlite, id, { dependsOn: o.parents.map(pick) }, now)
    case 'assign':
      return patchTask(sqlite, id, { assignee: o.assignee }, now)
    case 'when': {
      const after = o.parents.map(pick)
      const time = o.inSeconds === undefined ? {} : { at: after229(now, o.inSeconds) }
      const when =
        o.kind === 'wait' ? { kind: o.kind, after, rule: o.rule, ...time } : { kind: o.kind }
      const changed = patchTask(sqlite, id, { when }, now)
      if (o.kind === 'myself') asked.delete(id)
      else asked.add(id)
      return changed
    }
    case 'now': {
      const started = startNow(sqlite, id, now)
      asked.add(id)
      return started
    }
    case 'unwant': {
      const skipped = unwantTask(sqlite, id, now)
      if (!readTaskRow(sqlite, id)!.wanted) asked.delete(id)
      return skipped
    }
    case 'comment':
      return commentTask(sqlite, id, 'A word', 'reviewer', now)
    case 'run':
      return noteWork(sqlite, id, { runId: 'run-1', answer: { kind: 'finish' } }, now)
  }
}

const changes = (sqlite: DatabaseSync) =>
  (sqlite.prepare('SELECT total_changes() AS n').get() as { n: number }).n

function play(db: ScoreDb, ops: Op[], seen: Set<string>): void {
  db.tx((sqlite) => wipe(sqlite))
  const ids: string[] = []
  const asked = new Set<string>()
  ops.forEach((o, i) => {
    const now = at(i)
    db.tx((sqlite) => {
      const before = changes(sqlite)
      let done
      try {
        done = step(sqlite, o, ids, asked, now)
      } catch (error) {
        // Refused in words, and before anything was written: the caller's transaction may go on.
        if (!(error instanceof HttpError)) throw error
        expect([400, 409]).toContain(error.status)
        expect(changes(sqlite)).toBe(before)
        return
      }
      // One picture per touched task, and it is the stored one.
      const cards = (done?.drafts ?? []).filter((draft) => draft.type === 'task.upserted')
      expect(new Set(cards.map((draft) => draft.data.id)).size).toBe(cards.length)
      for (const { data } of cards)
        expect(data).toEqual(taskSummary(readProjectedTask(sqlite, data.id)!))
    })
    check(db.sqlite, now, asked)
    for (const row of rowsOf(db.sqlite)) seen.add(row.status)
  })
}

test('the picture equals the row, and no order of writes breaks a rule', () => {
  const db = open()
  migrate(db, migrationDir)
  const seen = new Set<string>()
  fc.assert(
    fc.property(fc.array(op, { minLength: 8, maxLength: 28 }), (ops) => play(db, ops, seen)),
    { numRuns: 120 },
  )
  // The runs above would prove little if they never got anywhere.
  expect([...seen].sort()).toEqual(
    ['archived', 'blocked', 'done', 'ready', 'review', 'running', 'scheduled', 'todo'].sort(),
  )
})

test('tasks never wait for each other in a circle, however long', () => {
  const db = open()
  migrate(db, migrationDir)
  fc.assert(
    fc.property(
      fc.integer({ min: 2, max: 8 }),
      fc.array(fc.tuple(index, index), { maxLength: 25 }),
      (size, edges) => {
        db.tx((sqlite) => {
          wipe(sqlite)
          const ids = Array.from(
            { length: size },
            () => createTask(sqlite, { ...person, title: 'Task' }, at(0)).task.id,
          )
          // The same graph beside it, with a search of its own: a link is refused exactly when it closes a circle.
          const up = new Map(ids.map((id) => [id, new Set<string>()]))
          const reaches = (from: string, to: string): boolean =>
            from === to || [...up.get(from)!].some((next) => reaches(next, to))
          for (const [a, b] of edges) {
            const [id, parent] = [ids[a % size]!, ids[b % size]!]
            const circle = reaches(parent, id)
            const link = () => patchTask(sqlite, id, { dependsOn: [...up.get(id)!, parent] }, at(1))
            if (circle) expect(link).toThrow('These tasks would wait for each other.')
            else {
              link()
              up.get(id)!.add(parent)
            }
          }
        })
      },
    ),
    { numRuns: 60 },
  )
})
