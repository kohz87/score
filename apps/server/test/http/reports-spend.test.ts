import fs from 'node:fs'
import { ReportsSchema } from '@score/contract'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { buildApp } from '../../src/app.ts'
import { loadConfig } from '../../src/config.ts'
import { reconcileAgents } from '../../src/domain/agents.ts'
import { storeProfile } from '../engines/engines-helpers.ts'
import { FakePort } from '../../src/hermes/fake/fake-port.ts'
import { setup } from '../hermes/live/gateway/helpers.ts'

// RT.R2-7: the spend of other engines than Hermes, through the route (row R2.5).

let env: ReturnType<typeof setup>
let app: ReturnType<typeof buildApp>
let port: FakePort
const now = Date.parse('2026-03-10T10:00:00Z')

beforeEach(async () => {
  env = setup()
  port = new FakePort(1, { db: env.db }, false)
  await port.start(env.ingest)
  await reconcileAgents(env.ingest, await port.listAgentDetails())
  app = buildApp({
    config: loadConfig({ SCORE_MODE: 'fake' }),
    logger: false,
    port,
    db: env.db,
    ingest: env.ingest,
    clock: () => now,
  })
})
afterEach(async () => {
  await app.close()
  await port.stop()
  await env.ingest.close()
  env.db.close()
  fs.rmSync(env.home, { recursive: true, force: true })
})

let n = 0
const addRun = (
  profile: string,
  runtime: string,
  cost: number | null,
  at = '08:00',
  status = 'completed',
) =>
  env.db.sqlite
    .prepare(
      `INSERT INTO runs (id, profile, origin, status, started_at, ended_at, updated_at, runtime, cost_usd, cost_kind)
       VALUES (?, ?, 'score', ?, ?, ?, '2026-03-10T09:30:00.000Z', ?, ?, ?)`,
    )
    .run(
      `run-${n++}`,
      profile,
      status,
      `2026-03-10T${at}:00.000Z`,
      status === 'completed' ? '2026-03-10T09:30:00.000Z' : null,
      runtime,
      cost,
      cost === null ? 'unknown' : 'estimated',
    )
const addCodexAgent = (id: string, removedAt: string | null = null) =>
  env.db.sqlite
    .prepare(
      `INSERT INTO coding_agents (id, name, runtime, workspace, permission, color, shape, created_at, removed_at)
       VALUES (?, ?, 'codex', '/tmp', 'read-only', '#4F6BED', 'hexagon', '2026-03-01T00:00:00.000Z', ?)`,
    )
    .run(id, id, removedAt)
const addLive = (id: string, runtime: string) =>
  env.db.sqlite
    .prepare('INSERT INTO agents_proj (id, detail) VALUES (?, ?)')
    .run(id, JSON.stringify({ name: id, runtime }))
const rowOf = async (id: string) => (await report()).byAgent.find((row) => row.agentId === id)
const csvOf = async (id: string) =>
  (await app.inject('/api/reports/export.csv?range=today')).body
    .split('\r\n')
    .find((line) => line.startsWith(`${id},`))
const report = async () =>
  ReportsSchema.parse((await app.inject('/api/reports?range=today')).json())

test('a partly known cost is shown with the number of runs that are missing, in the row, the total and the CSV', async () => {
  const before = (await report()).totals
  expect(before).not.toHaveProperty('spendUnknownRuns')
  storeProfile(env.db, 'coder', 'score')
  addRun('coder', 'score', 0.02)
  for (let i = 0; i < 9; i++) addRun('coder', 'score', null)
  const { byAgent, totals } = await report()
  expect(byAgent.find((row) => row.agentId === 'coder')).toMatchObject({
    runs: 10,
    spendUsd: 0.02,
    spendUnknownRuns: 9,
    spendBasis: 'estimated',
    runtime: 'score',
  })
  expect(totals.spendUsd).toBeCloseTo(before.spendUsd! + 0.02, 6)
  expect(totals).toMatchObject({ spendUnknownRuns: 9, spendEstimated: true })
  expect(totals.spendExcluded).toBeUndefined()
  expect(await csvOf('coder')).toMatch(/,0\.02,9,0,,,,,,$/)
})

test('an agent that went from Codex to Score keeps both apart: what was billed, and what its program used', async () => {
  addRun('coder', 'codex', null, '08:00')
  addRun('coder', 'score', 0.5, '09:00')
  expect((await report()).byAgent.find((row) => row.agentId === 'coder')).toMatchObject({
    spendUsd: 0.5,
    runtime: 'score',
    runs: 2,
  })
  expect(await rowOf('coder')).not.toHaveProperty('spendUnknownRuns')
  expect((await report()).codingAgents).toMatchObject({
    usd: null,
    rows: [{ agentId: 'coder', runtime: 'codex', runs: 1, usd: null, noTokenRuns: 1 }],
  })
})

test('a removed coding agent leaves the rows, the totals and what is said about them', async () => {
  const before = (await report()).totals
  addCodexAgent('gone', '2026-03-10T09:45:00.000Z')
  addRun('gone', 'codex', 0.75)
  addRun('gone', 'codex', null)
  const { byAgent, totals } = await report()
  expect(byAgent.some((row) => row.agentId === 'gone')).toBe(false)
  expect(totals).toEqual(before)
})

test('a Hermes agent the adapter says nothing about is unknown, not $0', async () => {
  const facts = port.reportFacts.bind(port)
  port.reportFacts = async (req) => {
    const given = await facts(req)
    delete given.spendUsd['builder']
    return given
  }
  const { byAgent, totals } = await report()
  const row = byAgent.find((item) => item.agentId === 'builder')
  expect(row).toMatchObject({ spendUsd: null, spendUnknownRuns: 1 })
  expect(totals.spendUnknownRuns).toBe(1)
})

test('a run still open without an amount is said, alone and beside a known amount, and is not unknown', async () => {
  const before = (await report()).totals
  expect(before).not.toHaveProperty('spendOpenRuns')
  storeProfile(env.db, 'coder', 'score')
  addLive('coder', 'score')
  addRun('coder', 'score', null, '09:00', 'running')
  let row = await rowOf('coder')
  expect(row).toMatchObject({ spendUsd: null, spendBasis: 'unknown', spendOpenRuns: 1 })
  expect(row).not.toHaveProperty('spendUnknownRuns')
  expect(await csvOf('coder')).toMatch(/,,0,1,,,,,,$/)
  let totals = (await report()).totals
  expect(totals).toMatchObject({ spendUsd: before.spendUsd, spendOpenRuns: 1 })
  expect(totals).not.toHaveProperty('spendUnknownRuns')

  addRun('coder', 'score', 0.02)
  addRun('coder', 'score', null, '09:10', 'waiting_for_approval')
  row = await rowOf('coder')
  expect(row).toMatchObject({ spendUsd: 0.02, spendBasis: 'estimated', spendOpenRuns: 2 })
  expect(await csvOf('coder')).toMatch(/,0\.02,0,2,,,,,,$/)
  totals = (await report()).totals
  expect(totals.spendUsd).toBeCloseTo(before.spendUsd! + 0.02, 6)
  expect(totals.spendOpenRuns).toBe(2)
})

test('a coding agent on the id of a deleted Hermes agent: the Hermes runs in the window are unknown, not $0', async () => {
  addCodexAgent('coder')
  addLive('coder', 'codex')
  addRun('coder', 'hermes', null, '07:00')
  addRun('coder', 'hermes', null, '07:30')
  expect(await rowOf('coder')).toMatchObject({
    runs: 2,
    spendUsd: null,
    spendUnknownRuns: 2,
    spendBasis: 'unknown',
    runtime: 'codex',
  })
  addRun('coder', 'codex', 0.02)
  expect(await rowOf('coder')).toMatchObject({
    runs: 3,
    spendUsd: null,
    spendUnknownRuns: 2,
    runtime: 'codex',
  })
})

test('a Hermes agent on the id of a removed coding agent keeps its engine, its runs and its spend, and no others', async () => {
  const before = await rowOf('builder')
  addCodexAgent('builder', '2026-03-10T07:45:00.000Z')
  addRun('builder', 'codex', 0.75, '07:00')
  addRun('builder', 'codex', null, '07:10')
  addRun('builder', 'hermes', null, '08:00')
  env.db.sqlite.exec(
    "UPDATE runs SET first_output_at = '2026-03-10T08:00:30.000Z', output_tokens = 90",
  )
  const { byAgent, speedByAgent, trend } = await report()
  expect(byAgent.find((row) => row.agentId === 'builder')).toEqual({ ...before, runs: 1 })
  expect(speedByAgent?.find((row) => row.agentId === 'builder')?.runs).toBe(1)
  expect(trend.at(-1)!.runs).toBe(1)
})

test('a stored run of a runtime this version does not know is an unknown run and never fails the report', async () => {
  const before = (await report()).totals
  addRun('coder', 'forgotten-engine', 0.3)
  const row = await rowOf('coder')
  expect(row).toMatchObject({ runs: 1, spendUsd: null, spendUnknownRuns: 1 })
  expect(row).not.toHaveProperty('runtime')
  expect((await report()).totals).toMatchObject({ spendUsd: before.spendUsd, spendUnknownRuns: 1 })
  addRun('coder', 'codex', 0.02, '07:00')
  expect(await rowOf('coder')).toMatchObject({
    spendUsd: null,
    spendUnknownRuns: 1,
    runtime: 'codex',
  })
})

test('a Score agent without runs spent nothing, and that is known; its row keeps its engine once it has runs', async () => {
  storeProfile(env.db, 'writer', 'score')
  addLive('writer', 'score')
  const idle = await rowOf('writer')
  expect(idle).toMatchObject({ runs: 0, spendUsd: 0 })
  expect(idle).not.toHaveProperty('spendUnknownRuns')
  expect((await report()).totals).not.toHaveProperty('spendUnknownRuns')
  // It ran on Codex before: the row is the live agent's, and the plan it used then is no spend.
  addRun('writer', 'codex', 0.25)
  expect(await rowOf('writer')).toMatchObject({ runs: 1, spendUsd: 0, runtime: 'score' })
})

test('a removed Score agent stays in the numbers', async () => {
  const before = (await report()).totals
  storeProfile(env.db, 'gone', 'score', true)
  addRun('gone', 'score', 0.5)
  expect(await rowOf('gone')).toMatchObject({ runs: 1, spendUsd: 0.5, runtime: 'score' })
  expect((await report()).totals.spendUsd).toBeCloseTo(before.spendUsd! + 0.5, 6)
})

test('GATE-1a: the spend by day holds what Score’s own agents cost, never what coding agents used', async () => {
  const before = (await report()).trend.at(-1)!
  addCodexAgent('coder')
  addRun('coder', 'codex', 0.75)
  addRun('coder', 'score', 0.5)
  addRun('coder', 'codex', null)
  const day = (await report()).trend.at(-1)!
  // This adapter has no Hermes costs, which count as one more unknown.
  expect(before.spendUsd).toBeNull()
  expect(day).toMatchObject({ runs: before.runs + 3, spendUnknownRuns: 1, spendEstimated: true })
  expect(day.spendUsd).toBe(0.5)
})

const callOf = (runId: string, k: number, model: string, cost: number | null) =>
  env.db.sqlite
    .prepare(
      `INSERT INTO model_calls (run_id, n, purpose, provider_id, model, outcome, input_tokens, output_tokens, cost_usd,
         cost_kind, started_at) VALUES (?, ?, 'turn', 'example', ?, 'ok', 10, 10, ?, ?, '2026-03-10T08:00:00.000Z')`,
    )
    .run(runId, k, model, cost, cost === null ? 'unknown' : 'reported')

test('spend by model: the calls of Score agents and the questions of apps, and the rest is said (U1-32)', async () => {
  const before = await report()
  // Only Hermes sessions: Score knows no model.
  expect(before.byModel).toBeUndefined()
  addRun('scout', 'score', 0.75, '08:00')
  const run = `run-${n - 1}`
  callOf(run, 1, 'example-large', 0.5)
  callOf(run, 2, 'example-small', 0.25)
  callOf(run, 3, 'example-small', null)
  // A search service knows no model, so it stands there under its own name (RT.R3-14).
  addRun('scout', 'score', 0.024, '08:05')
  env.db.sqlite
    .prepare(
      `INSERT INTO model_calls (run_id, n, purpose, service, outcome, cost_usd, cost_kind, searches, started_at)
       VALUES (?, 1, 'search', 'tavily', 'ok', 0.024, 'estimated', 1, '2026-03-10T08:05:00.000Z')`,
    )
    .run(`run-${n - 1}`)
  // A run whose cost isn't in the spend: its calls aren't either.
  addRun('scout', 'score', null, '08:10')
  callOf(`run-${n - 1}`, 1, 'example-large', 9)
  // Of a coding agent, which names no model.
  addCodexAgent('coder')
  addRun('coder', 'codex', 0.1)
  env.db.sqlite
    .prepare(
      `INSERT INTO app_calls (id, app_id, day, status, reserved_tokens, tokens, cost_usd, provider, model, at, ended_at)
       VALUES ('q', 'app', '2026-03-10', 'done', 10, 10, 1, 'example', 'example-small', ?, ?)`,
    )
    .run('2026-03-10T08:00:00.000Z', '2026-03-10T08:00:00.000Z')
  const { byModel, totals } = await report()
  expect(byModel!.slice(0, 2)).toEqual([
    { model: 'example-small', spendUsd: 1.25 },
    { model: 'example-large', spendUsd: 0.5 },
  ])
  expect(byModel).toContainEqual({
    ...{ model: 'Tavily (web search)', spendUsd: 0.024, estimated: true },
  })
  expect(byModel!.at(-1)).toMatchObject({ model: null })
  expect(byModel!.reduce((sum, row) => sum + row.spendUsd, 0)).toBeCloseTo(totals.spendUsd!, 5)
})
