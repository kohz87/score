import { enginePort } from '../../src/engines/registry.ts'
import { ORCH_ACKNOWLEDGEMENT_TEXT } from '@score/contract'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { recipeSchedule, setRecipeSchedule } from '../../src/domain/recipe-schedules.ts'
import { repeatingRunner } from '../../src/domain/repeating-runner.ts'
import { addCodingAgent, saveWorkflow, startWorkflow } from '../helpers/wf-coding.ts'
import { workerHarness, type WorkerHarness } from '../helpers/worker-harness.ts'
import { agent, definition, edge, end } from '../workflows/wf-harness.ts'
import {
  SENTENCE,
  nothingTurnedOff,
  recorder,
  serverLocator,
  turnBothOff,
  type Recorder,
} from './engines-off-helpers.ts'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// RT.E1: orchestration steps ("job steps"), workflows ("recipes") and schedules that name a Claude Code agent. They go
// through the real executor, coding runtime and unit backend; only the locator is the server's.

let dir: string
let record: Recorder
let h: WorkerHarness
beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'score-off-'))
  record = recorder(dir)
  h = await workerHarness({ coding: { locator: serverLocator(record) } })
  turnBothOff(h.db.sqlite)
  addCodingAgent(h, 'old', 'claude-code')
  addCodingAgent(h, 'dex', 'codex')
})
afterEach(async () => {
  await h.close()
  rmSync(dir, { recursive: true, force: true })
})

const recipe = (agentId: string) =>
  definition([agent('draft', { agentId }), end()], [edge('draft', 'done')])
const openRows = () =>
  h.rows(`SELECT id FROM runs WHERE status IN ('queued', 'running') AND runtime != 'hermes'`)
const runCount = () => h.rows('SELECT id FROM orchestrations').length

test('a job step: preflight says why, and the start is refused', async () => {
  const preflight = await h.orch.preflight('lead', ['old'])
  const [worker] = preflight.workers
  expect(worker).toMatchObject({ agentId: 'old', policyId: null })
  expect(worker!.readiness).not.toBe('ready')
  expect(JSON.stringify(preflight)).toContain(SENTENCE['claude-code'])
  await expect(h.create({ allowedAgents: ['old'] })).rejects.toThrow()
  expect(runCount()).toBe(0)
  expect(openRows()).toEqual([])
  nothingTurnedOff(record)
})

test('a recipe step: preflight says why, and the run is not created', async () => {
  const id = saveWorkflow(h, recipe('old'))
  const preflight = await h.orch.workflowPreflight(id, 1)
  expect(JSON.stringify(preflight)).toContain(SENTENCE['claude-code'])
  await expect(startWorkflow(h, recipe('old'), {}, { workflowId: id })).rejects.toThrow()
  expect(runCount()).toBe(0)
  expect(openRows()).toEqual([])
  nothingTurnedOff(record)
})

test('a schedule: the fire is recorded as failed, and nothing is left running', async () => {
  const now = () => new Date().toISOString()
  h.db.sqlite
    .prepare(
      `INSERT INTO rooms (id, name, kind, members, created_at, updated_at, role, routing)
       VALUES ('release', '#release', 'room', '["lead","old"]', ?, ?, 'room', 'exchanges')`,
    )
    .run(now(), now())
  const id = saveWorkflow(h, recipe('old'))
  const { mapping } = await h.orch.workflowPreflight(id, 1)
  const agentMap = mapping.map(({ agentId, incarnation }) => ({ agentId, incarnation }))
  // A recipe with a coding step can't be given a schedule at all (decision 183) ...
  expect(() =>
    h.db.tx((sqlite) =>
      setRecipeSchedule(
        sqlite,
        id,
        {
          schedule: 'every 1h',
          timezone: 'UTC',
          roomId: 'release',
          enabled: true,
          agentMap,
          acknowledgement: { text: ORCH_ACKNOWLEDGEMENT_TEXT },
        },
        now(),
      ),
    ),
  ).toThrow(/coding steps/)
  // ... and one the database holds anyway fails when it fires.
  h.db.sqlite
    .prepare(
      `INSERT INTO recipe_schedules (workflow_id, schedule, timezone, room_id, enabled, agent_map, anchor_at,
         next_run_at, set_at) VALUES (?, 'every 1h', 'UTC', 'release', 1, ?, ?, ?, ?)`,
    )
    .run(id, JSON.stringify(agentMap), now(), now(), now())
  const runner = repeatingRunner({
    orchestrator: h.orch,
    db: h.db,
    ingest: h.ingest,
    port: enginePort({ port: h.port, db: h.db }),
    clock: () => Date.now(),
  })
  const fired = await runner.fire(id, now())
  expect(fired.outcome).toBe('failed')
  expect(h.db.read((sqlite) => recipeSchedule(sqlite, id))!.lastRun).toMatchObject({
    outcome: 'failed',
    briefId: null,
  })
  expect(runCount()).toBe(0)
  expect(openRows()).toEqual([])
  nothingTurnedOff(record)
})

test('the same job step with a Codex agent is ready, so the set-up can start work', async () => {
  const preflight = await h.orch.preflight('lead', ['dex'])
  expect(preflight.workers[0]).toMatchObject({ agentId: 'dex', readiness: 'ready' })
  expect(record.runtimes()).toEqual(['codex'])
})
