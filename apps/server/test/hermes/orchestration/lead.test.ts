import { ORC_CAPABILITY_PLACEHOLDER } from '@score/contract'
import { afterEach, expect, test } from 'vitest'
import { hashCapability } from '../../../src/domain/orchestration/capability.ts'
import { Orchestrator } from '../../../src/domain/orchestration/executor.ts'
import { byTurn } from '../../../src/hermes/fake/fake-lead.ts'
import { attemptOf, endRun, type Harness } from '../../orchestration/harness.ts'
import { hermesHarness, type HermesHarness } from './hermes-harness.ts'

// What a job needs of a lead that Hermes runs: it calls Score over MCP, gets its capability in the input, and its end after a
// Stop proves nothing.

let h: HermesHarness
afterEach(async () => {
  await h?.close()
  h = undefined as never
})
const status = (id: string) => h.orch.summary(id).status

function liveLike(overrides: { mcpAvailable: boolean; enabled: boolean; token: boolean }) {
  const port = {
    mode: 'live' as const,
    startRun: h.port.startRun.bind(h.port),
    stopRun: h.port.stopRun.bind(h.port),
    listAgents: async () =>
      (await h.port.listAgents()).map((a) => ({ ...a, served: a.id !== 'designer' })),
  }
  if (overrides.enabled) h.access.patch('lead', { enabled: true })
  if (overrides.token) h.access.issueToken('lead')
  return new Orchestrator({
    db: h.db,
    ingest: h.ingest,
    port,
    access: h.access,
    fence: h.fence,
    mcpAvailable: overrides.mcpAvailable,
  })
}

test('preflight on a live adapter explains what is missing: listener, MCP access, token; tool readiness is unknown, never ok', async () => {
  h = await hermesHarness()
  const check = (p: Awaited<ReturnType<Orchestrator['preflight']>>, id: string) =>
    p.checks.find((c) => c.id === id)!
  const missing = await liveLike({ mcpAvailable: false, enabled: false, token: false }).preflight(
    'lead',
    ['builder'],
  )
  expect(missing.ok).toBe(false)
  expect(check(missing, 'listener').status).toBe('fail')
  expect(check(missing, 'listener').message).toContain('remote mode')
  expect(check(missing, 'lead_mcp_access').status).toBe('fail')
  expect(check(missing, 'lead_mcp_token').status).toBe('fail')
  expect(check(missing, 'tool_readiness').status).toBe('unknown')
  const ready = await liveLike({ mcpAvailable: true, enabled: true, token: true }).preflight(
    'lead',
    ['builder'],
  )
  expect(ready.ok).toBe(true)
  // The writes switch is not required (v3.1).
  expect(h.access.get('lead').writesEnabled).toBe(false)
  expect(check(ready, 'tool_readiness').status).toBe('unknown')
  expect(check(ready, 'tool_readiness').message).toContain("hasn't asked Score for its tools")
  // 3.7.8: what Score's MCP server last handed the lead decides. An old list fails with "Reload MCP"; a full one passes.
  const live = liveLike({ mcpAvailable: true, enabled: true, token: true })
  h.access.recordListed('lead', ['rooms.list', 'orch.plan', 'orch.assign'])
  const old = await live.preflight('lead', ['builder'])
  expect(check(old, 'tool_readiness').status).toBe('fail')
  expect(check(old, 'tool_readiness').message).toMatch(
    /last handed a tool list without orch\.cancel.*Reload MCP/,
  )
  // 3.13.2: a list handed out before 3.13 lacks the tools that release added; it no longer passes.
  const before313 = [
    'orch.plan',
    'orch.assign',
    'orch.cancel',
    'orch.ask',
    'orch.requestApproval',
    'orch.note',
    'orch.finish',
    'orch.receipt',
  ]
  h.access.recordListed('lead', before313)
  const stale = await live.preflight('lead', ['builder'])
  expect(check(stale, 'tool_readiness')).toMatchObject({ status: 'fail' })
  expect(check(stale, 'tool_readiness').message).toMatch(/orch\.check, orch\.vote.*Reload MCP/)
  h.access.recordListed('lead', [...before313, 'orch.check', 'orch.vote'])
  const full = await live.preflight('lead', ['builder'])
  expect(check(full, 'tool_readiness').status).toBe('ok')
  // A new key means a new connection: the old list no longer counts.
  h.access.issueToken('lead')
  expect(h.access.listed('lead')).toBeNull()
  // An agent Hermes does not serve fails the check.
  const unserved = await liveLike({ mcpAvailable: true, enabled: true, token: true }).preflight(
    'lead',
    ['designer'],
  )
  expect(check(unserved, 'allowed_agents').status).toBe('fail')
})

test('tool readiness: a lead whose Hermes lists old MCP tools fails with a reload instruction; a full list passes', async () => {
  h = await hermesHarness()
  h.access.patch('lead', { enabled: true })
  h.access.issueToken('lead')
  const make = (tools: string[] | null) =>
    new Orchestrator({
      db: h.db,
      ingest: h.ingest,
      port: {
        mode: 'live' as const,
        startRun: h.port.startRun.bind(h.port),
        stopRun: h.port.stopRun.bind(h.port),
        listAgents: async () => (await h.port.listAgents()).map((a) => ({ ...a, served: true })),
        mcpTools: async () => tools,
      },
      access: h.access,
      fence: h.fence,
      mcpAvailable: true,
    })
  const readiness = async (tools: string[] | null) =>
    (await make(tools).preflight('lead', ['builder'])).checks.find(
      (c) => c.id === 'tool_readiness',
    )!
  const old = await readiness(['rooms.list', 'orch.plan', 'orch.note'])
  expect(old.status).toBe('fail')
  expect(old.message).toContain('Reload MCP')
  expect(old.message).toContain('orch.assign')
  expect((await readiness(h.port.fakeMcpTools)).status).toBe('ok')
  expect((await readiness(null)).status).toBe('unknown')
  expect((await readiness(null)).message).toContain('reload MCP')
})

/** Every table's content as one string: what a stolen database file would show. */
function dump(): string {
  const tables = h.rows<{ name: string }>(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'",
  )
  return tables.map(({ name }) => JSON.stringify(h.rows(`SELECT * FROM ${name}`))).join('\n')
}

test('the capability is never stored: placeholder in the durable input, a hash in the table, nowhere else', async () => {
  const seen: string[] = []
  h = await hermesHarness({
    lead: {
      script: byTurn({
        1: async (t) => {
          seen.push(t.capability)
          await t.call('orch.note', { text: 'hello' })
          await t.call('orch.assign', { agent: 'builder', instruction: 'work' })
          // A lead that echoes its capability into its reply: the stored reply must be redacted.
          return `my capability is ${t.capability}`
        },
        2: async (t) => {
          seen.push(t.capability)
          await t.call('orch.finish', { outcome: 'success', summary: 'x' })
        },
      }),
    },
  })
  const id = await h.create({ gatePolicy: 'none' })
  await h.until(() => status(id) === 'succeeded' || status(id) === 'paused')
  expect(seen).toHaveLength(2)
  expect(seen[0]).not.toBe(seen[1])
  const everything = dump()
  for (const capability of seen) {
    expect(capability).toMatch(/^orc_[A-Za-z0-9_-]{43}$/)
    expect(everything).not.toContain(capability)
    expect(
      h.rows('SELECT 1 FROM orc_capabilities WHERE hash = ?', hashCapability(capability)),
    ).toHaveLength(1)
  }
  const input = h.rows<{ input: string }>(
    "SELECT input FROM orc_attempts WHERE kind = 'lead' ORDER BY n",
  )[0]!.input
  expect(input).toContain(ORC_CAPABILITY_PLACEHOLDER)
  // It has no tool texts of Score's, so what to do with an agent low on its limit stands here (PLAN 8.6).
  expect(input).toContain('ifQuotaLow: "ask_owner"')
  expect(input).not.toMatch(/orc_[A-Za-z0-9_-]{8,}/)
  // The streamed reply was redacted on the way into the room.
  const texts = h
    .rows<{ parts: string }>("SELECT parts FROM messages WHERE author_kind = 'agent'")
    .map((row) => row.parts)
    .join('\n')
  expect(texts).toContain('my capability is [redacted]')
})

test('a run that Hermes says was cancelled is no proof that its work has ended', async () => {
  h = await hermesHarness({
    lead: {
      script: byTurn({
        1: async (t) => {
          await t.call('orch.assign', { agent: 'builder', instruction: '[fake:hold]' })
        },
      }),
    },
  })
  const id = await h.create({ gatePolicy: 'none' })
  const step = () => attemptOf(h as unknown as Harness, id, 'step', 's1')[0]
  await h.until(() => step()?.state === 'running')
  await h.orch.stop(id)
  await h.until(() => step()!.stopAcknowledgedAt !== null)
  await h.settle(3000)
  expect(h.rows('SELECT status, terminal_source FROM runs WHERE id = ?', step()!.runId!)).toEqual([
    { status: 'cancelled', terminal_source: null },
  ])
  expect(step()!.state).toBe('unknown')
  expect(status(id)).toBe('stopping')
  await endRun(h as unknown as Harness, step()!.runId!, 'completed', 'late')
  await h.until(() => step()!.state === 'terminated')
})
