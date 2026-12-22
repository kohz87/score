import { expect, test } from 'vitest'
import { pruneOrchestrationRows } from '../../src/domain/orchestration/prune.ts'
import type { OrchRow } from '../../src/domain/orchestration/store.ts'
import { deleteRoom, roomDeletePlan } from '../../src/domain/room-delete.ts'
import { deleteToolRowsOfRun } from '../../src/runtimes/score/tool-rows.ts'
import { insertRow } from '../db-helpers.ts'
import { AT, engineSuite, rows } from './engine-helpers.ts'
import { DANGEROUS, gateOn, openRun } from './gate-helpers.ts'

engineSuite()

const TABLES = ['score_tool_runs', 'score_sandboxes', 'score_grants', 'approval_deliveries']

/** Two finished runs of one session: the second used what the person allowed "for this session" in the first. */
async function used(gone: string | null = AT) {
  const world = gateOn()
  const { db } = world
  const first = openRun(db, 'a')
  const asked = world.shell(first, DANGEROUS)
  await world.answer('session')
  await asked
  const second = openRun(db, 'b')
  expect(await world.shell(second, DANGEROUS)).toMatchObject({ do: 'run' })
  for (const id of ['a', 'b'])
    insertRow(db.sqlite, 'score_sandboxes', {
      ...{ id, run_id: id, agent_id: 'builder', kind: 'docker', container_id: id },
      ...{ created_at: AT, gone_at: gone },
    })
  db.sqlite.exec("UPDATE runs SET status = 'completed'")
  db.sqlite.exec("UPDATE rooms SET kind = 'room', role = 'room' WHERE id = 'direct-builder'")
  return world
}
const counts = (db: Awaited<ReturnType<typeof used>>['db']) =>
  [...TABLES, 'approvals'].map((table) => rows(db, `SELECT * FROM ${table}`).length)

test('13 #33: a room with a finished Score step, a card, a grant and sandboxes can be deleted', async () => {
  const { db } = await used()
  db.tx((sqlite) => deleteRoom(sqlite, 'direct-builder', 'builder', AT))
  expect(counts(db)).toEqual([0, 0, 0, 0, 0])
  expect(rows(db, 'SELECT * FROM score_sessions')).toEqual([])
  expect(rows(db, 'PRAGMA foreign_key_check')).toEqual([])
})

test('a command that may still run keeps the room, with a sentence, until it is gone', async () => {
  const { db } = await used(null)
  const before = counts(db)
  expect(roomDeletePlan(db.sqlite, 'direct-builder').blocked).toBe('room_busy')
  const remove = () => db.tx((sqlite) => deleteRoom(sqlite, 'direct-builder', 'builder', AT))
  expect(remove).toThrow('A command of this chat is still being stopped. Try again in a minute.')
  expect(counts(db)).toEqual(before)
  db.sqlite.prepare('UPDATE score_sandboxes SET gone_at = ?').run(AT)
  remove()
  expect(counts(db)).toEqual([0, 0, 0, 0, 0])
})

test('runs are pruned one by one in either order; an approval stays while another run was started on it', async () => {
  for (const order of [
    ['a', 'b'],
    ['b', 'a'],
  ]) {
    const { db } = await used()
    const prune = (id: string) =>
      db.tx((sqlite) => {
        deleteToolRowsOfRun(sqlite, id)
        sqlite.prepare('DELETE FROM runs WHERE id = ?').run(id)
      })
    prune(order[0]!)
    expect(rows(db, 'SELECT * FROM approvals')).toHaveLength(1)
    prune(order[1]!)
    expect(counts(db)).toEqual([0, 0, 0, 0, 0])
    expect(rows(db, 'PRAGMA foreign_key_check')).toEqual([])
  }
})

test('13 #33: an old orchestration is pruned, and only once no command of it may still run', async () => {
  const { db } = await used(null)
  // Its rows as the executor leaves them, without the brief a real one hangs on.
  db.sqlite.exec('PRAGMA foreign_keys = OFF')
  insertRow(db.sqlite, 'orchestrations', {
    ...{ id: 'orc', title: 'x', goal: 'x', planner: 'workflow', allowed_agents: '[]' },
    ...{ room_id: 'direct-builder', brief_id: 'none', gate_policy: 'none', max_steps: 1 },
    ...{ max_lead_turns: 0, max_concurrent_steps: 1, lead_turn_estimate_usd: 0 },
    ...{ step_estimate_usd: 0, status: 'succeeded', acknowledgement: '{}', preflight: '{}' },
    ...{ reserve_bytes: 0, created_at: AT, updated_at: AT, ended_at: AT },
  })
  for (const [n, id] of ['a', 'b'].entries())
    insertRow(db.sqlite, 'orc_attempts', {
      ...{ id, orchestration_id: 'orc', kind: 'step', n: n + 1, agent_id: 'builder' },
      ...{ agent_incarnation: 'x', session_id: 's-1', turn_id: `turn-${id}`, message_id: id },
      ...{ state: 'terminated', input: '', created_at: AT, updated_at: AT },
    })
  db.sqlite.exec('PRAGMA foreign_keys = ON')
  const orchestration = { id: 'orc', room_id: 'direct-builder', ended_at: AT, status: 'succeeded' }
  const prune = () =>
    db.tx((sqlite) => pruneOrchestrationRows(sqlite, orchestration as OrchRow, AT))
  const before = counts(db)
  expect(prune).toThrow('still being stopped')
  expect([counts(db), rows(db, 'SELECT id FROM runs')]).toEqual([
    before,
    [{ id: 'a' }, { id: 'b' }],
  ])
  db.sqlite.prepare('UPDATE score_sandboxes SET gone_at = ?').run(AT)
  prune()
  expect(counts(db)).toEqual([0, 0, 0, 0, 0])
  expect(rows(db, 'SELECT * FROM runs')).toEqual([])
})
