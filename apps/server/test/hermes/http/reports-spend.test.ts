import fs from 'node:fs'
import { ReportsSchema } from '@score/contract'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { buildApp } from '../../../src/app.ts'
import { loadConfig } from '../../../src/config.ts'
import { reconcileAgents } from '../../../src/domain/agents.ts'
import { FakePort } from '../../../src/hermes/fake/fake-port.ts'
import { setup } from '../live/gateway/helpers.ts'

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
const rowOf = async (id: string) => (await report()).byAgent.find((row) => row.agentId === id)
const report = async () =>
  ReportsSchema.parse((await app.inject('/api/reports?range=today')).json())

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
