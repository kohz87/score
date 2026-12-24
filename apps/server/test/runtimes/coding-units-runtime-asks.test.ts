import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import {
  addAgent,
  afterEachHarness,
  beforeEachHarness,
  boot,
  cliCalls,
  coding,
  app,
  db,
  errors,
  fake,
  launches,
  makeRoom,
  processLaunches,
  request,
  runs,
  say,
} from './coding-units-runtime-helpers.ts'

// RT.CC-11 under the supervised unit: the same line, the same card, and the unit's own time leaves room for the waiting.
beforeEach(beforeEachHarness)
afterEach(afterEachHarness)

const cards = () =>
  db.sqlite.prepare('SELECT id, status, closed_reason FROM approvals ORDER BY rowid').all() as {
    id: string
    status: string
    closed_reason: string | null
  }[]
const asked = () =>
  vi.waitFor(() => expect(cards()[0]?.status).toBe('pending'), { timeout: 15_000, interval: 20 })
const ended = () =>
  vi.waitFor(() => expect(runs()[0]!.status).not.toMatch(/queued|running|waiting/), {
    timeout: 20_000,
    interval: 20,
  })

async function start(maxTurnMs: number) {
  await coding.close()
  await app.close()
  await boot({ maxTurnMs })
  await addAgent({ permission: 'workspace-write' })
  await makeRoom()
  await say('@coder [fixture:asks]')
  await asked()
}

test('a card is answered after the turn’s own time has long passed, and the turn ends well', async () => {
  await start(4_000)
  await new Promise((resolve) => setTimeout(resolve, 4_500))
  expect(runs()[0]!.status).toBe('waiting_for_approval')
  const { id } = cards()[0]!
  expect(
    (await request('POST', `/api/approvals/${id}/decision`, { choice: 'once' })).statusCode,
  ).toBe(202)
  await ended()
  expect(runs()[0]).toMatchObject({ status: 'completed', error: null })
  expect(processLaunches).toBe(0)
  expect(launches()).toMatchObject([{ phase: 'settled' }])
  expect(cliCalls()[0]!.args).toContain('--mcp-config')
  // The unit's own limit is behind all the waiting a turn may do.
  // The check whether units work at all starts one of its own, before the turn's.
  const limits = [
    ...fake.calls
      .flat()
      .join(' ')
      .matchAll(/RuntimeMaxSec=(\d+)/g),
  ].map((m) => Number(m[1]))
  expect(limits.at(-1)).toBeGreaterThan(4 * 3600)
  expect(errors).toEqual([])
})

test('Stop ends the unit and closes the card', async () => {
  await start(60_000)
  await coding.stopRun({ agentId: 'coder', runId: runs()[0]!.id })
  await ended()
  expect(runs()[0]!.status).toBe('cancelled')
  expect(cards()).toMatchObject([{ status: 'withdrawn', closed_reason: 'run_ended' }])
  expect(db.sqlite.prepare('SELECT count(*) AS n FROM coding_allows').get()).toEqual({ n: 0 })
})
