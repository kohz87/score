import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { byTurn } from '../../src/hermes/fake/fake-lead.ts'
import type { CodingRuntimeDeps } from '../../src/runtimes/coding/service.ts'
import type { OrchestratorOptions } from '../../src/domain/orchestration/executor.ts'
import { recordRefusal } from '../../src/domain/orchestration/ops.ts'
import type { AttemptRow } from '../../src/domain/orchestration/store.ts'
import { addCodingAgent, startWorkflow, wfRunOf } from '../helpers/wf-coding.ts'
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

// RT.E1 review finding 1: a step admitted before the server turned its engine off is refused once, for good, in the
// engine's own words. Before the fix it was retried up to 20 times and then blamed on Hermes.

vi.setConfig({ testTimeout: 90_000, hookTimeout: 30_000 })

const SENT = SENTENCE['claude-code']
let dir: string
let record: Recorder
let h: WorkerHarness
// Read again at every boot: what a restart changes.
let coding: Partial<CodingRuntimeDeps>
let orchestrator: Partial<OrchestratorOptions>

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'score-off-restart-'))
  record = recorder(dir)
  coding = {}
  // Every release is held, so the step stays admitted and unstarted until the restart.
  orchestrator = { retryMs: 20, releaseChecks: { policy: () => 'hold' } }
})
afterEach(async () => {
  await h?.close()
  rmSync(dir, { recursive: true, force: true })
})

const generations = () =>
  h.rows<{ closed_cause: string | null }>(
    'SELECT closed_cause FROM orc_generations ORDER BY generation',
  )
const held = () => generations().some((row) => row.closed_cause === 'hold')
const step = () =>
  h.rows<{ status: string; disposition: string | null }>(
    'SELECT status, disposition FROM orc_steps',
  )[0]!

async function restartTurnedOff(): Promise<void> {
  await h.orch.idle()
  coding.locator = serverLocator(record)
  turnBothOff(h.db.sqlite)
  delete orchestrator.releaseChecks
  await h.restart()
}

/** One refusal, and none after it, however long the executor is left. */
async function expectOneRefusal(): Promise<void> {
  await h.until(() => generations().at(-1)?.closed_cause === 'engine_off')
  const before = generations().length
  for (let tick = 0; tick < 5; tick++) {
    h.orch.kick()
    await new Promise((resolve) => setTimeout(resolve, 40))
    await h.orch.idle()
  }
  expect(generations()).toHaveLength(before)
  expect(generations().filter((row) => row.closed_cause === 'engine_off')).toHaveLength(1)
  expect(
    h.rows(
      "SELECT id FROM orc_attempts WHERE kind = 'step' AND (refused_total > 0 OR next_try_at IS NOT NULL)",
    ),
  ).toEqual([])
  nothingTurnedOff(record)
}

test('a lead-planned step: failed at once, and the lead is told why', async () => {
  h = await workerHarness({
    coding,
    orchestrator,
    lead: {
      script: byTurn({
        1: async (t) => {
          await t.call('orch.assign', { agent: 'coder', instruction: '[fixture:basic] hello' })
          return 'assigned'
        },
        ...Object.fromEntries([2, 3, 4, 5].map((turn) => [turn, async () => 'looking'])),
      }),
    },
  })
  h.addAgent()
  await h.create()
  await h.until(held)
  await restartTurnedOff()
  await expectOneRefusal()
  expect(step()).toEqual({ status: 'failed', disposition: `engine_off: ${SENT}` })
  expect(h.rows(`SELECT detail FROM orc_causes WHERE kind = 'step_failed'`)).toEqual([
    { detail: SENT },
  ])
})

test('a recipe step: waits for the person with the reason, and Try again refuses', async () => {
  h = await workerHarness({ coding, orchestrator })
  addCodingAgent(h, 'old', 'claude-code')
  const id = await startWorkflow(
    h,
    definition([agent('draft', { agentId: 'old' }), end()], [edge('draft', 'done')]),
  )
  await h.until(held)
  await restartTurnedOff()
  await expectOneRefusal()
  expect(step()).toEqual({ status: 'blocked', disposition: `engine_off: ${SENT}` })
  const node = () => wfRunOf(h, id).nodeStates.find((item) => item.nodeId === 'draft')!
  await h.until(() => node().reason === SENT)
  expect(node()).toMatchObject({ state: 'running', waitingFor: 'agent_unavailable' })
  expect(h.orch.workflowSummary(id).needsYou).toContainEqual({
    kind: 'coding_held_back',
    nodeId: 'draft',
  })

  const written = () => [
    h.rows('SELECT * FROM orc_attempts'),
    h.rows('SELECT * FROM orc_history'),
    h.journal.readOwn(),
  ]
  const before = written()
  await expect(
    Promise.resolve().then(() =>
      h.orch.wfTryAgain(id, 'draft', {
        expectedNodeRevision: node().revision,
        orchestrationRevision: wfRunOf(h, id).revision,
      }),
    ),
  ).rejects.toThrow(SENT)
  expect(written()).toEqual(before)
})

test('the release check names a turned-off engine, not a changed agent', async () => {
  h = await workerHarness({ coding })
  addCodingAgent(h, 'old', 'claude-code')
  const report = await h.coding.workerFacts().report('old')
  coding.locator = serverLocator(record)
  turnBothOff(h.db.sqlite)
  await h.restart()
  expect(h.coding.workerFacts().checkPolicy('old', report.policy!)).toEqual({
    ok: false,
    cause: 'engine_off',
    detail: SENT,
  })
  nothingTurnedOff(record)
})

test('a coding step refused to its limit is blamed on its own engine, not on Hermes', async () => {
  h = await workerHarness({
    coding,
    orchestrator,
    lead: {
      script: byTurn({
        1: async (t) => {
          await t.call('orch.assign', { agent: 'cx', instruction: '[fixture:basic] hello' })
          return 'assigned'
        },
      }),
    },
  })
  h.addAgent('cx', 'codex')
  const id = await h.create({ allowedAgents: ['cx'] })
  await h.until(held)
  const attempt = h.rows<AttemptRow>(`SELECT * FROM orc_attempts WHERE kind = 'step'`)[0]!
  recordRefusal(
    h.db.sqlite,
    { id, planner: 'lead' },
    { ...attempt, refused_total: 19 },
    9,
    new Date().toISOString(),
  )
  const reason = 'Codex refused this step 20 times'
  expect(step()).toEqual({ status: 'failed', disposition: `engine_refused: ${reason}` })
  expect(h.rows(`SELECT detail FROM orc_causes WHERE kind = 'step_failed'`)).toEqual([
    { detail: reason },
  ])
})
