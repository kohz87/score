import fc from 'fast-check'
import { afterEach, beforeEach, expect, test } from 'vitest'
import type { ScoreDb } from '../../../src/db/index.ts'
import { migrate } from '../../../src/db/index.ts'
import { deriveBriefEvents } from '../../../src/domain/brief-events.ts'
import { linkTasks } from '../../../src/domain/brief-links.ts'
import { actionableBriefTasks } from '../../../src/domain/brief-queries.ts'
import { holdable, recordHolds, type HoldOwner } from '../../../src/domain/holds.ts'
import { currentOnly, ownershipOf, stampHistoryId } from '../../../src/domain/ownership.ts'
import { createTask, moveTask, patchTask } from '../../../src/domain/score-tasks/store.ts'
import { isPaused as isTaskPaused } from '../../../src/domain/score-tasks/task-work.ts'
import { HttpError } from '../../../src/errors.ts'
import { createTaskHolds, type TaskHolds } from '../../../src/http/task-holds.ts'
import { createIngest, type DomainEventDraft, type Ingest } from '../../../src/hub/ingest.ts'
import type { DatabaseSync } from 'node:sqlite'
import { migrationDir, open } from '../../db-helpers.ts'
import { seedHistory, withFlag } from '../../helpers/kanban-attempts-seed.ts'
import { at, person, scorePort, statusOf, wipe } from './helpers.ts'

// R5-4e, R5-4f: pauses of a brief, an agent and the team at once, through the real holds with Score's store behind the port.

const HOLD_TABLES = ['brief_paused_tasks', 'agent_paused_tasks', 'team_paused_tasks']
let db: ScoreDb
let ingest: Ingest
let holds: TaskHolds
let clock = 0
let n = 0

beforeEach(() => {
  db = open()
  migrate(db, migrationDir)
  // Briefs and rooms are not what these tests are about.
  db.sqlite.exec('PRAGMA foreign_keys = OFF')
  ingest = createIngest(db, { deriveEvents: deriveBriefEvents })
  holds = createTaskHolds({ port: scorePort(db, ingest, () => at(clock)), db, ingest })
})
afterEach(async () => {
  withFlag(false)
  await ingest.close()
})

const submit = (apply: (sqlite: DatabaseSync) => DomainEventDraft[]) =>
  ingest.submit({ source: 'test', identity: `t${n++}`, apply: ({ sqlite }) => apply(sqlite) })

const PAUSED: Record<HoldOwner['kind'], [on: string, off: string, is: string]> = {
  brief: [
    'UPDATE briefs SET paused_at = ?2 WHERE id = ?1',
    'UPDATE briefs SET paused_at = NULL WHERE id = ?1',
    'SELECT 1 FROM briefs WHERE id = ?1 AND paused_at IS NOT NULL',
  ],
  agent: [
    'INSERT OR IGNORE INTO agent_pauses (agent_id, paused_at) VALUES (?1, ?2)',
    'DELETE FROM agent_pauses WHERE agent_id = ?1',
    'SELECT 1 FROM agent_pauses WHERE agent_id = ?1',
  ],
  team: [
    "UPDATE team_state SET paused_at = ?2 WHERE id = 1 AND ?1 = 'team'",
    "UPDATE team_state SET paused_at = NULL WHERE id = 1 AND ?1 = 'team'",
    "SELECT 1 FROM team_state WHERE ?1 = 'team' AND paused_at IS NOT NULL",
  ],
}
const isPaused = (owner: HoldOwner) =>
  db.sqlite.prepare(PAUSED[owner.kind][2]).get(owner.id) !== undefined

/** What the three pause routes do: the intent in one transaction, then the parking. */
async function pause(owner: HoldOwner): Promise<void> {
  await submit((sqlite) => {
    sqlite.prepare(PAUSED[owner.kind][0]).run(owner.id, at(clock))
    const tasks = sqlite.prepare('SELECT id, status, assignee FROM score_tasks').all() as {
      id: string
      status: string
      assignee: string
    }[]
    const ofBrief =
      owner.kind === 'brief'
        ? actionableBriefTasks(sqlite, owner.id).map(({ taskId }) => taskId)
        : []
    const mine = tasks.filter(
      (task) =>
        owner.kind === 'team' ||
        (owner.kind === 'agent' ? task.assignee === owner.id : ofBrief.includes(task.id)),
    )
    const free = mine.filter((task) => holdable(sqlite, task.id, task.status))
    recordHolds(sqlite, owner, free.map((task) => task.id), at(clock)) // prettier-ignore
    return []
  })
  expect(await holds.apply(owner, () => isPaused(owner))).toEqual([])
}
async function resume(owner: HoldOwner): Promise<void> {
  await submit((sqlite) => {
    sqlite.prepare(PAUSED[owner.kind][1]).run(owner.id)
    return []
  })
  expect(await holds.release(owner)).toEqual([])
}

const holdsOf = (id: string) =>
  HOLD_TABLES.flatMap((table) =>
    db.sqlite.prepare(`SELECT 1 FROM ${table} WHERE task_id = ?`).all(id),
  ).length

const OWNERS: HoldOwner[] = [
  { kind: 'brief', id: 'b0' },
  { kind: 'brief', id: 'b1' },
  { kind: 'agent', id: 'builder' },
  { kind: 'agent', id: 'reviewer' },
  { kind: 'team', id: 'team' },
]
const pick = fc.nat({ max: 5 })
const op = fc.oneof(
  fc.record({ do: fc.constant('pause' as const), owner: fc.constantFrom(...OWNERS) }),
  fc.record({ do: fc.constant('resume' as const), owner: fc.constantFrom(...OWNERS) }),
  fc.record({
    do: fc.constant('create' as const),
    wanted: fc.boolean(),
    assignee: fc.constantFrom('builder', 'reviewer'),
    brief: fc.constantFrom('b0', 'b1', null),
    after: fc.option(pick, { nil: null }),
  }),
  fc.record({
    do: fc.constant('move' as const),
    i: pick,
    move: fc.constantFrom(
      'start' as const,
      'begin' as const,
      'finish' as const,
      'complete' as const,
      'block' as const,
      'unblock' as const,
      'archive' as const,
    ),
  }),
  fc.record({ do: fc.constant('assign' as const), i: pick, to: fc.constantFrom('builder', 'reviewer') }), // prettier-ignore
)

test.each([
  ['off', false],
  ['on', true],
])(
  'attempts %s: a task is parked while any hold is left, freed with the last one, and Resume starts nothing',
  async (_, on) => {
    if (on) {
      withFlag(true)
      seedHistory(db.sqlite, { history: 'kh_first', state: 'active' })
    }
    let parked = 0
    await fc.assert(
      fc.asyncProperty(fc.array(op, { minLength: 6, maxLength: 24 }), async (ops) => {
        db.tx((sqlite) => {
          wipe(sqlite, [...HOLD_TABLES, 'brief_tasks', 'briefs', 'agent_pauses'])
          sqlite.exec('UPDATE team_state SET paused_at = NULL')
          for (const id of ['b0', 'b1'])
            sqlite
              .prepare(
                "INSERT INTO briefs (id, room_id, title, started_at, started_by) VALUES (?, 'room', 'B', ?, 'you')",
              )
              .run(id, at(0))
        })
        const ids: string[] = []
        const asked = new Set<string>()
        for (const o of ops) {
          clock++
          if (o.do === 'pause') await pause(o.owner)
          else if (o.do === 'resume') await resume(o.owner)
          else if (o.do === 'create')
            await submit((sqlite) => {
              // Nothing new can wait for an archived task.
              const open = ids.filter((id) => statusOf(sqlite, id) !== 'archived')
              const dependsOn =
                o.after === null || !open.length ? [] : [open[o.after % open.length]!]
              const { task, drafts } = createTask(
                sqlite,
                { ...person, title: 'Task', wanted: o.wanted, assignee: o.assignee, dependsOn },
                at(clock),
              )
              ids.push(task.id)
              if (o.wanted) asked.add(task.id)
              if (o.brief)
                linkTasks(sqlite, o.brief, [{ taskId: task.id, origin: 'plan' }], at(clock))
              return drafts
            })
          else if (ids.length) {
            const id = ids[o.i % ids.length]!
            const work = { jobId: 'job', messageId: 'message' }
            await submit((sqlite) => {
              try {
                if (o.do === 'assign')
                  return patchTask(sqlite, id, { assignee: o.to }, at(clock)).drafts
                // "Unblock" on a parked task, as `taskAction` takes it: out of the pause by hand.
                const byHand = o.move === 'unblock' && statusOf(sqlite, id) === 'scheduled'
                const move = byHand ? 'unpark' : o.move
                const moved = moveTask(sqlite, id, move, at(clock), move === 'begin' ? { work } : {}) // prettier-ignore
                if (byHand) return moved.drafts
                if (o.move === 'start' || o.move === 'unblock') asked.add(id)
                return moved.drafts
              } catch (error) {
                if (error instanceof HttpError) return []
                throw error
              }
            })
          }
          // What `app-task-parking.ts` does after each commit.
          expect(await holds.applyPending(isPaused)).toBe(0)
          for (const id of ids) {
            const status = statusOf(db.sqlite, id)
            if (['todo', 'ready', 'scheduled'].includes(status))
              expect(status === 'scheduled', status).toBe(holdsOf(id) > 0)
            if (status === 'scheduled') parked++
            if (status === 'ready') expect(asked.has(id)).toBe(true)
          }
        }
        for (const owner of OWNERS) await resume(owner)
        for (const id of ids) {
          expect(holdsOf(id)).toBe(0)
          expect(statusOf(db.sqlite, id)).not.toBe('scheduled')
        }
      }),
      { numRuns: 40 },
    )
    expect(parked).toBeGreaterThan(50)
  },
)

/** Everything a pause touches, over a change of the board Hermes keeps. */
async function overLineages(kind: HoldOwner['kind']): Promise<void> {
  const owner = OWNERS.find((candidate) => candidate.kind === kind)!
  db.sqlite
    .prepare(
      "INSERT INTO briefs (id, room_id, title, started_at, started_by) VALUES ('b0', 'room', 'B', ?, 'you')",
    )
    .run(at(0))
  let id = ''
  await submit((sqlite) => {
    const { task, drafts } = createTask(sqlite, { ...person, title: 'T', wanted: true }, at(0))
    id = task.id
    linkTasks(sqlite, 'b0', [{ taskId: id, origin: 'plan' }], at(0))
    return drafts
  })
  await pause(owner)
  expect(statusOf(db.sqlite, id)).toBe('scheduled')
  db.sqlite.exec(
    `UPDATE kanban_histories SET state = 'closed', closed_at = '${at(5)}' WHERE state != 'closed'`,
  )
  seedHistory(db.sqlite, { history: 'kh_next', state: 'active' })
  await resume(owner)
  expect(statusOf(db.sqlite, id)).toBe('ready')
  expect(holdsOf(id)).toBe(0)
}

test.each(['brief', 'agent', 'team'] as const)(
  'attempts off: a pause of a %s holds a Score task and lets it go',
  (kind) => overLineages(kind),
)
// R5-4f: whoever asks whether a row is current says whose task it is; a Score task belongs to no board.
test.each(['brief', 'agent', 'team'] as const)(
  'attempts on: a pause of a %s holds a Score task and lets it go',
  (kind) => {
    withFlag(true)
    seedHistory(db.sqlite, { history: 'kh_first', state: 'active' })
    return overLineages(kind)
  },
)

// Fixed bug: the hold that had parked it was still there as `held`, so nothing parked the task a second time.
test.each(['brief', 'agent', 'team'] as const)(
  'a task that is blocked and unblocked, or taken out by hand, during a pause of a %s is parked again',
  async (kind) => {
    const owner = OWNERS.find((candidate) => candidate.kind === kind)!
    let id = ''
    await submit((sqlite) => {
      sqlite
        .prepare(
          "INSERT INTO briefs (id, room_id, title, started_at, started_by) VALUES ('b0', 'room', 'B', ?, 'you')",
        )
        .run(at(0))
      const { task, drafts } = createTask(sqlite, { ...person, title: 'T', wanted: true }, at(0))
      id = task.id
      linkTasks(sqlite, 'b0', [{ taskId: id, origin: 'plan' }], at(0))
      return drafts
    })
    await pause(owner)
    for (const moves of [['block', 'unblock'], ['unpark']] as const) {
      for (const move of moves)
        await submit((sqlite) => moveTask(sqlite, id, move, at(1), {}).drafts)
      expect(statusOf(db.sqlite, id)).toBe('ready')
      // Between the commit and the parking too, nothing starts it.
      expect(isTaskPaused(db.sqlite, id, 'builder')).toBe(true)
      expect(await holds.applyPending(isPaused)).toBe(0)
      expect(statusOf(db.sqlite, id)).toBe('scheduled')
    }
    await resume(owner)
    expect([statusOf(db.sqlite, id), holdsOf(id)]).toEqual(['ready', 0])
    expect(isTaskPaused(db.sqlite, id, 'builder')).toBe(false)
  },
)

test('attempts on: Score’s rows are never stamped and always current, whatever the board does', () => {
  withFlag(true)
  const table = db.sqlite
  const held = () => {
    const only = currentOnly(table, 'h.history_id')
    return table
      .prepare(`SELECT h.task_id AS id FROM agent_paused_tasks h WHERE 1 = 1${only.sql} ORDER BY 1`)
      .all(...only.params)
      .map((row) => row['id'])
  }
  const hold = (id: string, history: string | null) =>
    table
      .prepare(
        "INSERT INTO agent_paused_tasks (agent_id, task_id, blocked_at, history_id) VALUES ('builder', ?, ?, ?)",
      )
      .run(id, at(0), history)
  hold('st_1', null)
  hold('st_2', 'kh_gone')
  hold('t_1', 'kh_live')
  hold('t_2', null)
  // `_` stands for itself: a Hermes id that only looks alike is no Score task.
  hold('stx3', null)
  expect(held()).toEqual(['st_1', 'st_2'])
  seedHistory(table, { history: 'kh_live', state: 'active' })
  expect(held()).toEqual(['st_1', 'st_2', 't_1'])
  expect(stampHistoryId(table)).toBe('kh_live')
  expect(stampHistoryId(table, 't_1')).toBe('kh_live')
  expect(stampHistoryId(table, 'st_1')).toBeNull()
  for (const history of [null, 'kh_gone', 'kh_live'])
    expect(ownershipOf(table, history, 'st_1')).toBe('current')
  expect(ownershipOf(table, null, 't_1')).toBe('inert')
  expect(ownershipOf(table, null)).toBe('inert')
  table.exec("UPDATE kanban_histories SET state = 'paused'")
  expect(held()).toEqual(['st_1', 'st_2'])
})
