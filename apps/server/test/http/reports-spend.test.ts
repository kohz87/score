import fs from 'node:fs'
import { ReportsSchema, type Runtime } from '@score/contract'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { buildApp } from '../../src/app.ts'
import { loadConfig } from '../../src/config.ts'
import { reconcileAgents } from '../../src/domain/agents.ts'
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
const addRun = (profile: string, runtime: Runtime, cost: number | null, at = '08:00') =>
  env.db.sqlite
    .prepare(
      `INSERT INTO runs (id, profile, origin, status, started_at, ended_at, updated_at, runtime, cost_usd, cost_kind)
       VALUES (?, ?, 'score', 'completed', ?, '2026-03-10T09:30:00.000Z', '2026-03-10T09:30:00.000Z', ?, ?, ?)`,
    )
    .run(
      `run-${n++}`,
      profile,
      `2026-03-10T${at}:00.000Z`,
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
const report = async () =>
  ReportsSchema.parse((await app.inject('/api/reports?range=today')).json())

test('a partly known cost is shown with the number of runs that are missing, in the row, the total and the CSV', async () => {
  const before = (await report()).totals
  expect(before).not.toHaveProperty('spendUnknownRuns')
  addCodexAgent('coder')
  addRun('coder', 'codex', 0.02)
  for (let i = 0; i < 9; i++) addRun('coder', 'codex', null)
  const { byAgent, totals } = await report()
  expect(byAgent.find((row) => row.agentId === 'coder')).toMatchObject({
    runs: 10,
    spendUsd: 0.02,
    spendUnknownRuns: 9,
    spendBasis: 'estimated',
    runtime: 'codex',
  })
  expect(totals.spendUsd).toBeCloseTo(before.spendUsd! + 0.02, 6)
  expect(totals).toMatchObject({ spendUnknownRuns: 9, spendEstimated: true })
  expect(totals.spendExcluded).toBeUndefined()
  const csv = await app.inject('/api/reports/export.csv?range=today')
  expect(csv.body.split('\r\n').find((line) => line.startsWith('coder,'))).toMatch(/,0\.02,9$/)
})

test('an agent that went from Codex to Score keeps both', async () => {
  addRun('coder', 'codex', null, '08:00')
  addRun('coder', 'score', 0.5, '09:00')
  expect((await report()).byAgent.find((row) => row.agentId === 'coder')).toMatchObject({
    spendUsd: 0.5,
    spendUnknownRuns: 1,
    runtime: 'score',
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
