import { chmodSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { beforeEach, expect, test } from 'vitest'
import { CliLocator } from '../../src/runtimes/coding/cli.ts'
import {
  coding,
  db,
  dir,
  makeRoom,
  rebootWith,
  request,
  roomId,
  runRow,
  seedCrashedRun,
  setEnv,
  setupCodingRuntime,
  style,
  workspace,
} from './coding-runtime-helpers.ts'
import {
  SENTENCE,
  TURNED_OFF,
  nothingTurnedOff,
  openRuns,
  preflightWithUnits,
  recorder,
  seedAgents,
  codexOnly,
  type Recorder,
} from './engines-off-helpers.ts'

// RT.E1: everything besides a turn that could ask a turned-off CLI something, and what must still work for its agents.

setupCodingRuntime()

let record: Recorder
beforeEach(async () => {
  record = recorder(dir)
  await rebootWith({ locator: codexOnly(record) })
  await seedAgents()
  record.clear()
})

const agentOf = { 'claude-code': 'coder', antigravity: 'agy1' } as const

test.each(TURNED_OFF)('%s: create, version, models, usage and quota', async (runtime) => {
  const made = await request('POST', '/api/coding-agents', {
    id: 'again',
    name: 'Again',
    runtime,
    workspace,
    style,
    permission: 'read-only',
    acknowledgeReads: true,
  })
  expect(made.statusCode).toBe(422)
  expect(made.json().error).toMatchObject({
    code: 'cli_not_installed',
    message: SENTENCE[runtime],
  })

  const listed = await request('GET', '/api/coding-agents/runtimes')
  expect(listed.json().items.map((item: { runtime: string }) => item.runtime)).toEqual(['codex'])

  const agents = (await request('GET', '/api/coding-agents')).json().items as {
    id: string
    cli: { state: string; version: string | null }
  }[]
  expect(agents.find((agent) => agent.id === agentOf[runtime])!.cli).toMatchObject({
    state: 'not_supported',
    version: null,
  })

  const models = await request('GET', `/api/coding-agents/runtimes/${runtime}/models?fresh=1`)
  expect(models.json()).toEqual({ models: [], source: 'none' })

  for (const url of [
    `/api/coding-agents/runtimes/${runtime}/quota`,
    `/api/coding-agents/${agentOf[runtime]}/quota`,
  ]) {
    const quota = await request('GET', url)
    // Antigravity reads its quota by running the CLI, so it says why it won't; Claude Code's is the last stored one.
    if (runtime === 'antigravity') expect(quota.json().error.message).toBe(SENTENCE[runtime])
    else expect(quota.json()).toEqual({ quota: null })
  }

  if (runtime === 'antigravity')
    await expect(coding.usage(runtime)).rejects.toThrow(SENTENCE[runtime])
  await coding.quotaSource().refresh()
  expect(await coding.interactiveCommand(agentOf[runtime])).toBeNull()
  const report = await preflightWithUnits(agentOf[runtime])
  expect(report).toMatchObject({
    readiness: 'not_installed',
    detail: expect.stringContaining(SENTENCE[runtime]),
    policy: null,
    policyId: null,
  })
  nothingTurnedOff(record)
  expect(openRuns()).toEqual([])
})

test.each(TURNED_OFF)('%s: start-up recovery, history, spend and Remove', async (runtime) => {
  const agent = agentOf[runtime]
  const now = new Date().toISOString()
  db.sqlite
    .prepare(
      `INSERT INTO runs (id, profile, origin, score_turn_id, status, model, started_at, updated_at, runtime, cost_usd,
         cost_kind) VALUES ('old', ?, 'score', 'turn-old', 'completed', NULL, ?, ?, ?, 0.5, 'estimated')`,
    )
    .run(agent, now, now, runtime)
  db.sqlite
    .prepare(
      `INSERT INTO runs (id, profile, origin, score_turn_id, status, model, started_at, updated_at, runtime)
       VALUES ('open', ?, 'score', 'turn-open', 'running', NULL, ?, ?, ?)`,
    )
    .run(agent, now, now, runtime)

  expect(await coding.recover()).toBeGreaterThanOrEqual(1)
  expect(openRuns()).toEqual([])
  expect(runRow('open').status).not.toBe('running')

  // The old run still reads with its engine and its cost.
  expect(
    db.sqlite.prepare("SELECT runtime, cost_usd, cost_kind FROM runs WHERE id = 'old'").get(),
  ).toEqual({ runtime, cost_usd: 0.5, cost_kind: 'estimated' })
  const spend = (await request('GET', '/api/reports?range=7d')).json()
  expect(spend.byAgent.find((row: { agentId: string }) => row.agentId === agent)).toMatchObject({
    spendUsd: null,
    runtime,
  })
  expect(spend.codingAgents.rows).toMatchObject([{ agentId: agent, runtime, runs: 2 }])

  const removed = await request('DELETE', `/api/coding-agents/${agent}`)
  expect(removed.statusCode, removed.body).toBe(204)
  nothingTurnedOff(record)
})

test('a crashed run with a process record is recovered without starting the CLI', async () => {
  seedCrashedRun('crashed', { pid: 2 ** 22 + 1 })
  await coding.recover()
  expect(openRuns()).toEqual([])
  expect(record.started()).toEqual([])
})

// As in live mode: no fake CLI, the CLIs found by name. Each stand-in records that it ran.
test('a locator that finds programs by name starts neither claude nor agy, though both are on PATH', async () => {
  const bin = join(dir, 'bin')
  mkdirSync(bin)
  const byName = recorder(dir)
  byName.clear()
  for (const [name, runtime] of [
    ['claude', 'claude-code'],
    ['agy', 'antigravity'],
    ['codex', 'codex'],
  ]) {
    writeFileSync(
      join(bin, name!),
      `#!${process.execPath}
process.argv.splice(2, 0, ${JSON.stringify(runtime)})
import(${JSON.stringify(pathToFileURL(byName.script).href)})
`,
    )
    chmodSync(join(bin, name!), 0o755)
  }
  setEnv('PATH', bin)
  await rebootWith({ locator: new CliLocator({ offered: ['codex'] }) })
  await coding.details()
  await coding.locator.info()
  for (const runtime of TURNED_OFF) {
    await coding.models(runtime, true)
    await coding.quotaOfRuntime(runtime).catch(() => null)
  }
  for (const id of ['coder', 'agy1']) expect(await coding.interactiveCommand(id)).toBeNull()
  nothingTurnedOff(byName)
  // The control: Codex was asked its version by name, so the stand-ins do record.
  expect(byName.runtimes()).toEqual(['codex'])
})

// Review finding 6: a setting that could never apply is refused, not reported as saved.
test.each(TURNED_OFF)(
  '%s: a chat effort or model is refused with the sentence',
  async (runtime) => {
    const room = await makeRoom()
    const agent = agentOf[runtime]
    db.sqlite
      .prepare('UPDATE rooms SET members = ? WHERE id = ?')
      .run(JSON.stringify([agent]), room)
    for (const [path, body] of [
      ['efforts', { effort: 'high' }],
      ['models', { model: 'opus' }],
    ] as const) {
      const url = `/api/rooms/${roomId}/${path}/${agent}`
      const refused = await request('PUT', url, body)
      expect(refused.statusCode, refused.body).toBe(422)
      expect(refused.json().error.message).toBe(SENTENCE[runtime])
    }
    // Going back to its own stays allowed.
    const cleared = await request('PUT', `/api/rooms/${roomId}/efforts/${agent}`, { effort: null })
    expect(cleared.statusCode, cleared.body).toBe(200)
    nothingTurnedOff(record)
  },
)
