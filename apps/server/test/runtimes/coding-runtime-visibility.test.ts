import { MessageSchema } from '@score/contract'
import { expect, test, vi } from 'vitest'
import {
  addAgent,
  coding,
  finished,
  makeRoom,
  replies,
  request,
  runs,
  say,
  setupCodingRuntime,
} from './coding-runtime-helpers.ts'

setupCodingRuntime()

test('Reports: what coding agents used is no spend, and nothing of it is unknown', async () => {
  await addAgent()
  await addAgent({ id: 'cx', name: 'Cx', runtime: 'codex', acknowledgeReads: true })
  await makeRoom()
  await say('@coder one')
  await finished(1)
  await say('@cx two')
  await finished(2)
  const report = (await request('GET', '/api/reports?range=7d')).json()
  const byAgent = Object.fromEntries(
    report.byAgent.map((row: { agentId: string }) => [row.agentId, row]),
  )
  expect(byAgent.coder).toMatchObject({
    spendUsd: null,
    runtime: 'claude-code',
    runs: 1,
  })
  expect(byAgent.cx).toMatchObject({
    spendUsd: null,
    runtime: 'codex',
    runs: 1,
  })
  for (const said of ['spendEstimated', 'spendExcluded', 'spendUnknownRuns'])
    expect(report.totals).not.toHaveProperty(said)
  // Their tokens are there; no price list is in use here.
  expect(report.codingAgents.usd).toBeNull()
  expect(report.codingAgents.rows).toHaveLength(2)
  for (const row of report.codingAgents.rows) {
    expect(row).toMatchObject({ runs: 1, usd: null })
    expect(row.tokensIn).toBeGreaterThan(0)
    expect(row.tokensCached).toBeLessThanOrEqual(row.tokensIn)
  }
  // The limits of rooms, workflows and goals go on counting what Claude Code says of its cost.
  expect(runs().map((run) => run.cost_usd)).toEqual(expect.arrayContaining([0.0123, null]))
})

test('Now sees the coding agent’s runs with their runtime', async () => {
  await addAgent()
  await makeRoom()
  await say('@coder go')
  await finished()
  const now = (await request('GET', '/api/now')).json()
  expect(JSON.stringify(now)).toContain('"coder"')
  expect(JSON.stringify(now)).toContain('"runtime":"claude-code"')
})

test('removing an agent hides it; a running turn must be stopped first', async () => {
  await addAgent()
  await makeRoom()
  await say('@coder [fixture:slow] hold')
  await vi.waitFor(() => expect(runs()[0]?.status).toBe('running'), { timeout: 10_000 })
  expect((await request('DELETE', '/api/coding-agents/coder')).statusCode).toBe(409)
  await coding.close()
  await finished()
  expect((await request('DELETE', '/api/coding-agents/coder')).statusCode).toBe(204)
  expect(
    ((await request('GET', '/api/agents')).json().items as { id: string }[]).some(
      (item) => item.id === 'coder',
    ),
  ).toBe(false)
  expect(MessageSchema.safeParse(replies()[0]).success).toBe(true)
  const report = (await request('GET', '/api/reports?range=7d')).json()
  expect(report.byAgent.some((row: { agentId: string }) => row.agentId === 'coder')).toBe(false)
})
