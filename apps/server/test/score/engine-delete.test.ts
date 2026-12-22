import { expect, test } from 'vitest'
import { pruneOrchestrationRows } from '../../src/domain/orchestration/prune.ts'
import type { OrchRow } from '../../src/domain/orchestration/store.ts'
import { deleteRoom } from '../../src/domain/room-delete.ts'
import { deleteScoreRowsOfRun } from '../../src/runtimes/score/transcript.ts'
import {
  AT,
  copyOf,
  ended,
  engineOn,
  engineSuite,
  entriesOf,
  rows,
  turnFor,
} from './engine-helpers.ts'
import { delegate, helpersWorld } from './sub-agents-helpers.ts'
import { step } from './tools-loop-helpers.ts'

engineSuite()

test('13 #33: deleting the room takes sessions and entries along and leaves the calls', async () => {
  const made = copyOf()
  const { db } = made
  const { engine } = engineOn(made)
  const { runId } = await engine.startRun(turnFor(db))
  await ended(db, runId)
  const kept = await engine.startRun(turnFor(db, 'lead'))
  await ended(db, kept.runId)
  // A Direct chat can't be deleted: R3's rooms can.
  db.sqlite.exec("UPDATE rooms SET kind = 'room', role = 'room' WHERE id = 'direct-builder'")
  db.tx((sqlite) => deleteRoom(sqlite, 'direct-builder', 'builder', AT))
  expect(rows(db, 'SELECT agent_id FROM score_sessions')).toEqual([{ agent_id: 'lead' }])
  expect(entriesOf(db, runId)).toEqual([])
  expect(entriesOf(db, kept.runId)).toHaveLength(2)
  expect(rows(db, 'SELECT run_id FROM model_calls')).toHaveLength(2)
  expect(rows(db, 'PRAGMA foreign_key_check')).toEqual([])
})

test('13 #33: a room takes the transcripts and cards of the helpers in it along (RT.R4-9)', async () => {
  const world = helpersWorld([step('', delegate(['one', 'two']))], {})
  const { db } = world
  const runId = await world.start()
  await world.over(runId)
  expect(rows(db, 'SELECT 1 FROM score_sessions')).toHaveLength(3)
  db.sqlite.exec("UPDATE rooms SET kind = 'room', role = 'room' WHERE id = 'direct-builder'")
  db.tx((sqlite) => deleteRoom(sqlite, 'direct-builder', 'builder', AT))
  for (const table of ['score_sessions', 'score_entries', 'subagents'])
    expect([table, rows(db, `SELECT * FROM ${table}`)]).toEqual([table, []])
  expect(rows(db, 'SELECT 1 FROM model_calls')).toHaveLength(4)
  expect(rows(db, 'PRAGMA foreign_key_check')).toEqual([])
})

test('13 #33: pruning a run takes its entries, and the session with the last of them', async () => {
  const made = copyOf()
  const { db } = made
  const { engine } = engineOn(made)
  const runs: string[] = []
  for (let i = 0; i < 2; i++) {
    runs.push((await engine.startRun(turnFor(db))).runId)
    await ended(db, runs[i]!)
  }
  db.tx((sqlite) => deleteScoreRowsOfRun(sqlite, runs[0]!))
  expect(rows(db, 'SELECT * FROM score_sessions')).toHaveLength(1)
  expect(entriesOf(db, runs[1]!)).toHaveLength(2)
  db.tx((sqlite) => deleteScoreRowsOfRun(sqlite, runs[1]!))
  expect(rows(db, 'SELECT * FROM score_sessions')).toEqual([])
  expect(rows(db, 'SELECT * FROM model_calls')).toHaveLength(2)
})

test('13 #33: pruning an old orchestration with a finished Score step works', async () => {
  const made = copyOf()
  const { db } = made
  const turn = turnFor(db)
  const { runId } = await engineOn(made).engine.startRun(turn)
  await ended(db, runId)
  // Its rows as the executor leaves them, without the brief a real one hangs on.
  db.sqlite.exec('PRAGMA foreign_keys = OFF')
  db.sqlite
    .prepare(
      `INSERT INTO orchestrations (id, title, goal, planner, allowed_agents, room_id, brief_id, gate_policy, max_steps,
         max_lead_turns, max_concurrent_steps, lead_turn_estimate_usd, step_estimate_usd, status, acknowledgement, preflight,
         reserve_bytes, created_at, updated_at, ended_at)
       VALUES ('orc', 'x', 'x', 'workflow', '[]', 'direct-builder', 'none', 'none', 1, 0, 1, 0, 0, 'succeeded', '{}', '{}', 0, ?, ?, ?)`,
    )
    .run(AT, AT, AT)
  db.sqlite
    .prepare(
      `INSERT INTO orc_attempts (id, orchestration_id, kind, n, agent_id, agent_incarnation, session_id, turn_id, message_id,
         state, input, created_at, updated_at)
       VALUES ('attempt', 'orc', 'step', 1, 'builder', 'x', 's', ?, ?, 'terminated', '', ?, ?)`,
    )
    .run(turn.turnId, `reply:${turn.turnId}`, AT, AT)
  db.sqlite.exec("UPDATE message_runs SET orchestration_attempt_id = 'attempt'")
  db.sqlite.exec('PRAGMA foreign_keys = ON')
  const orchestration = { id: 'orc', room_id: 'direct-builder', ended_at: AT, status: 'succeeded' }
  db.tx((sqlite) => pruneOrchestrationRows(sqlite, orchestration as OrchRow, AT))
  for (const table of ['runs', 'score_entries', 'score_sessions', 'orc_attempts'])
    expect(rows(db, `SELECT * FROM ${table}`), table).toEqual([])
  expect(rows(db, 'SELECT run_id FROM model_calls')).toEqual([{ run_id: runId }])
})
