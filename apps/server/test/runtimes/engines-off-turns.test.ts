import { beforeEach, expect, test, vi } from 'vitest'
import { CliLocator } from '../../src/runtimes/coding/cli.ts'
import {
  coding,
  db,
  dir,
  finished,
  makeRoom,
  rebootWith,
  replies,
  request,
  roomId,
  runs,
  say,
  setupCodingRuntime,
} from './coding-runtime-helpers.ts'
import {
  SENTENCE,
  TURNED_OFF,
  nothingTurnedOff,
  openReplies,
  openRuns,
  recorder,
  seedAgents,
  serverLocator,
  type Recorder,
} from './engines-off-helpers.ts'

// RT.E1: chat turns, queued turns and retries of a turned-off engine start no program and leave nothing open, while Codex
// works in the same set-up.

setupCodingRuntime()

let record: Recorder
beforeEach(async () => {
  record = recorder(dir)
  await rebootWith({ locator: serverLocator(record) })
  await seedAgents()
  await makeRoom()
})

const agentOf = { 'claude-code': 'coder', antigravity: 'agy1' } as const
const repliesOf = (agent: string) =>
  replies().filter((reply) => reply.author.kind === 'agent' && reply.author.agentId === agent)
const textOf = (agent: string) => JSON.stringify(repliesOf(agent).at(-1)?.parts ?? [])
const nothingOpen = () => {
  expect(openRuns()).toEqual([])
  expect(openReplies()).toEqual([])
}
const settled = (agent: string, count: number) =>
  vi.waitFor(
    () => {
      expect(repliesOf(agent)).toHaveLength(count)
      nothingOpen()
    },
    { timeout: 15_000, interval: 50 },
  )

test.each(TURNED_OFF)('a chat turn and its retry for a %s agent start nothing', async (runtime) => {
  const agent = agentOf[runtime]
  await say(`@${agent} please do it`)
  await settled(agent, 1)
  expect(textOf(agent)).toContain(SENTENCE[runtime])
  const first = repliesOf(agent)[0]!

  const retried = await request('POST', `/api/rooms/${roomId}/messages/${first.id}/retry`)
  expect(retried.statusCode, retried.body).toBe(202)
  await vi.waitFor(nothingOpen, { timeout: 15_000 })
  expect(textOf(agent)).toContain(SENTENCE[runtime])
  expect(runs()).toEqual([])
  nothingTurnedOff(record)
})

test('Codex still takes a turn in the same set-up, and the recorder sees it', async () => {
  await say('@dex please do it')
  await finished()
  await settled('dex', 1)
  expect(runs().at(-1)).toMatchObject({ profile: 'dex', status: 'completed' })
  expect(record.runtimes()).toEqual(['codex'])
})

test('the recorder does see claude-code when the engine is not turned off (the control)', async () => {
  await rebootWith({ locator: new CliLocator({ fakeCli: record.script, cacheMs: 0 }) })
  await say('@coder please do it')
  await finished()
  expect(record.runtimes()).toContain('claude-code')
})

// The offered list is the array the locator reads, so a test can turn an engine off between admission and launch.
test.each(TURNED_OFF)(
  'a %s turn queued before it was turned off does not start when its place comes',
  async (runtime) => {
    const agent = agentOf[runtime]
    const offered: ('claude-code' | 'codex' | 'antigravity')[] = [
      'claude-code',
      'codex',
      'antigravity',
    ]
    await rebootWith({ locator: new CliLocator({ fakeCli: record.script, cacheMs: 0, offered }) })
    await say(`@${agent} [fixture:slow] first`)
    const turnsStarted = () => record.started().filter((args) => !args.includes('--version'))
    await vi.waitFor(() => expect(turnsStarted()).toHaveLength(1), { timeout: 15_000 })
    await say(`@${agent} second`)
    offered.splice(0, offered.length, 'codex')
    record.clear()
    const running = db.sqlite
      .prepare("SELECT id FROM runs WHERE status = 'running' AND profile = ?")
      .get(agent) as { id: string }
    await coding.stopRun({ agentId: agent, runId: running.id })
    await vi.waitFor(
      () => {
        expect(repliesOf(agent)).toHaveLength(2)
        nothingOpen()
      },
      { timeout: 15_000 },
    )
    expect(textOf(agent)).toContain(SENTENCE[runtime])
    nothingTurnedOff(record)
  },
)
