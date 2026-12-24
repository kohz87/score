import fc from 'fast-check'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import type { CodingRuntimeDeps } from '../../src/runtimes/coding/service.ts'
import { addCodingAgent, saveWorkflow, startWorkflow } from '../helpers/wf-coding.ts'
import { workerHarness, type WorkerHarness } from '../helpers/worker-harness.ts'
import { agent, definition, edge, end } from '../workflows/wf-harness.ts'
import {
  nothingTurnedOff,
  recorder,
  serverLocator,
  trapByName,
  turnBothOff,
  type Recorder,
} from './engines-off-helpers.ts'

// RT.E1: jobs, recipes and restarts for a turned-off engine, in random orders, never start it. The real executor, coding
// runtime and unit backend; only the locator is the server's.

vi.setConfig({ testTimeout: 180_000, hookTimeout: 30_000 })

let dir: string
let record: Recorder
let h: WorkerHarness
let path: string | undefined
const coding: Partial<CodingRuntimeDeps> = {}

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'score-off-orch-'))
  record = recorder(dir)
  path = process.env['PATH']
  process.env['PATH'] = `${trapByName(dir, record)}:${path}`
  coding.locator = serverLocator(record)
  h = await workerHarness({ coding })
  turnBothOff(h.db.sqlite)
  addCodingAgent(h, 'old', 'claude-code')
  addCodingAgent(h, 'dex', 'codex')
})
afterEach(async () => {
  await h.close()
  process.env['PATH'] = path
  rmSync(dir, { recursive: true, force: true })
})

const recipe = (agentId: string) =>
  definition([agent('draft', { agentId }), end()], [edge('draft', 'done')])

type Agent = 'old' | 'dex'
const CALLS = {
  jobPreflight: (id: Agent) => h.orch.preflight('lead', [id]),
  jobStart: (id: Agent) => h.create({ allowedAgents: [id] }),
  recipePreflight: (id: Agent) => h.orch.workflowPreflight(saveWorkflow(h, recipe(id)), 1),
  recipeStart: (id: Agent) => startWorkflow(h, recipe(id)),
  report: (id: Agent) => h.coding.workerFacts().report(id),
  restart: async () => {
    await h.orch.idle()
    coding.locator = serverLocator(record)
    await h.restart()
  },
}
type Call = keyof typeof CALLS
const NAMES = Object.keys(CALLS) as Call[]

test.each(NAMES.filter((name) => name !== 'restart'))(
  'the %s call reaches the locator for a Codex agent',
  async (call) => {
    const offers = coding.locator!.offers.bind(coding.locator)
    const asked = vi.fn()
    vi.spyOn(coding.locator!, 'offers').mockImplementation((driver) => {
      if (driver.runtime === 'codex') asked()
      return offers(driver)
    })
    coding.locator!.invalidate()
    await CALLS[call]('dex')
    expect(asked).toHaveBeenCalled()
    nothingTurnedOff(record)
  },
)

test('random orders of job, recipe and restart calls never start a turned-off CLI', async () => {
  const step = fc.constantFrom(...NAMES)
  await fc.assert(
    fc.asyncProperty(fc.array(step, { minLength: 1, maxLength: 5 }), async (calls) => {
      for (const call of calls) await CALLS[call]('old').catch(() => null)
      nothingTurnedOff(record)
      // A refused start leaves no run behind.
      expect(h.rows('SELECT id FROM orchestrations')).toEqual([])
    }),
    { numRuns: 15 },
  )
})
