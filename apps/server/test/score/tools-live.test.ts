import { existsSync } from 'node:fs'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { noSecrets } from './no-secrets.ts'
import { patchScoreAgent } from '../../src/domain/score-agents/store.ts'
import type { SandboxStatus } from '@score/contract'
import { ASK_PERSON } from '../../src/runtimes/score/tools/ask-person.ts'
import { modelName, nameTable } from '../../src/runtimes/score/tools/names.ts'
import { SYSTEMCTL } from '../../src/runtimes/coding/unit-systemd-types.ts'
import type { ToolRun } from '../../src/runtimes/score/turn-tools.ts'
import { createHelpers } from '../../src/runtimes/score/sub-agents/helpers.ts'
import { buildScoreTools } from '../../src/start-server-score-tools.ts'
import { defaultRootPolicy } from '../../src/workspace/policy.ts'
import { copyOf, engineSuite, rows } from './engine-helpers.ts'
import { openRun } from './gate-helpers.ts'
import { passed } from './local-made-up.ts'
import { INSTALLATION } from './docker-made-up.ts'
import { madeUpLive } from './tools-live-helpers.ts'

// The live parts as they are joined, on a made-up Docker and computer.

engineSuite()
const priceCall = () => ({ kind: 'unknown' as const })
beforeEach(() => {
  vi.stubEnv('DOCKER_HOST', undefined)
  vi.stubEnv('XDG_RUNTIME_DIR', undefined)
})
afterEach(() => vi.unstubAllEnvs())

function live() {
  const made = copyOf()
  const world = madeUpLive(made)
  const { clock, docker, programs, home, errors, notes } = world
  docker.program = () => ({ ms: 5, code: 0, output: [['out', Buffer.from('hello\n')]] })
  const tools = buildScoreTools({
    ...{ ...made, clock, programs, home, fake: false, installationId: INSTALLATION },
    policy: defaultRootPolicy([home]),
    helpers: createHelpers({ ...made, clock, priceCall, onError: (e) => void errors.push(e) }),
    ...noSecrets,
    onError: (error) => void errors.push(error),
    onNote: (text) => void notes.push(text),
  })
  const paused: string[] = []
  const parts = tools.engineTools({
    paused: (runId) => void paused.push(runId),
    resume: () => Promise.resolve(),
  })
  const place = (patch: Parameters<typeof patchScoreAgent>[2]) =>
    made.db.tx((sqlite) => patchScoreAgent(sqlite, 'builder', patch, '2026-12-23T00:00:00.000Z'))
  const begin = (runId: string): ToolRun => {
    const open = openRun(made.db, runId)
    return { ...open, turnId: 't', place: parts.placeOf(made.db.sqlite, 'builder')! }
  }
  const asks = (run: ToolRun, name: string, args: object, step = 1) => {
    const requestId = `${run.runId}:${step}:1`
    const table = nameTable(['shell', 'read_file', ASK_PERSON.name])
    return parts.gate.ask(
      { ...{ requestId, runId: run.runId, step, call: 1 }, name, args },
      { ...run, table },
      new AbortController().signal,
    )
  }
  const call = async (run: ToolRun, name: 'shell' | 'read_file', args: object, step = 1) => {
    const signal = new AbortController().signal
    const requestId = `${run.runId}:${step}:1`
    const asked = { requestId, runId: run.runId, step, call: 1, name, args }
    const table = nameTable(['shell', 'read_file'])
    const answer = await parts.gate.ask(asked, { ...run, table }, signal)
    if (answer.do !== 'run') throw new Error(JSON.stringify(answer))
    return clock.until(parts.runners[name].run(answer.allowed, signal))
  }
  return { ...world, ...made, tools, parts, place, begin, asks, call }
}

test('a command runs where the agent’s settings say, and nowhere else when that isn’t there', async () => {
  const { parts, place, begin, call, workspace, docker, computer, confined, clock, db } = live()
  place({ workspace })
  await clock.until(parts.cleanUp())
  await clock.pass(1000)
  const run = begin('run-1')
  // The look at Docker made a container of its own.
  const before = docker.started.length
  expect(await call(run, 'shell', { command: 'make' })).toEqual({ state: 'ok', text: 'hello\n' })
  expect([docker.started.length - before, computer.began.length]).toEqual([1, 0])
  expect(docker.containers.size).toBe(0)
  expect(rows(db, 'SELECT kind FROM score_sandboxes WHERE gone_at IS NOT NULL')).toEqual([
    { kind: 'docker' },
  ])

  // Docker breaks: this computer doesn't stand in for it.
  docker.mode = () => 'error'
  const none = await call(run, 'shell', { command: 'make' }, 2)
  expect(none).toMatchObject({ state: 'error', text: expect.stringContaining('nothing ran') })
  expect(computer.commands).toEqual([])

  // And Docker not for this computer, whose walls don't stand. A command asks there first; a file is read without asking.
  docker.mode = () => 'ok'
  place({ sandbox: 'local' })
  const here = begin('run-2')
  const calls = docker.started.length
  expect(await call(here, 'read_file', { path: 'a.txt' })).toMatchObject({ state: 'error' })
  expect([docker.started.length, computer.began]).toEqual([calls, []])
  expect(parts.facts(here).sandboxReady).toBe(false)
  confined.off = passed
  expect(parts.facts(here).sandboxReady).toBe(true)
  parts.close!()
})

test('an agent without a folder has every tool but commands and files (NEW-1)', async () => {
  const { parts, begin, asks, place, docker } = live()
  const run = begin('run-1')
  expect(run.place).toEqual({ sandbox: 'docker', network: false, folder: '' })
  expect(parts.facts(run)).toMatchObject({ hasWorkspace: false, sandboxReady: false })
  expect(parts.facts(run).own.map(({ name }) => name)).toContain(ASK_PERSON.name)
  const question = { question: 'Which one?', options: ['One', 'Two'] }
  expect(await asks(run, modelName(ASK_PERSON.name), question)).toMatchObject({ do: 'run' })
  for (const [step, name, args] of [
    [2, 'shell', { command: 'ls' }],
    [3, 'read_file', { path: 'a.txt' }],
  ] as const)
    expect(await asks(run, name, args, step)).toEqual({
      do: 'refused',
      text: expect.stringContaining('no folder'),
    })
  // One that is gone, or was given a folder meanwhile, still gets nothing.
  place({ workspace: '/work' })
  expect(await asks(run, modelName(ASK_PERSON.name), question, 4)).toMatchObject({ do: 'refused' })
  expect(docker.started).toEqual([])
  parts.close!()
})

test.skipIf(!existsSync(SYSTEMCTL))(
  'a systemd that never lists its units gives a reason after ten seconds, and an answer still counts (NEW-5)',
  async () => {
    vi.stubEnv('XDG_RUNTIME_DIR', '/made-up')
    const { parts, clock, tools, programs, confined } = live()
    confined.off = passed
    let answers = false
    programs.runTool = () => Promise.resolve({ code: answers ? 0 : 1, stdout: '', stderr: '' })
    await parts.cleanUp()
    const reason = () => {
      const offer = tools.sandboxes.localOffer(false)
      return offer.ready ? null : offer.reason
    }
    expect(reason()).toContain('still looking')
    await clock.pass(10_100)
    expect(reason()).toContain('systemctl --user status')
    // It isn't taken for an empty list.
    await clock.pass(600_000)
    expect(reason()).toContain('systemctl --user status')
    answers = true
    await clock.pass(60_100)
    expect(reason()).toBeNull()
    parts.close!()
  },
)

test('what a page and a turn are told of Docker is what the last look said, with a reason and no path', async () => {
  const { parts, place, begin, workspace, docker, clock, tools, home } = live()
  place({ workspace })
  docker.mode = () => 'error'
  await clock.until(parts.cleanUp())
  const run = begin('run-1')
  await clock.until(parts.prepare!(run, new AbortController().signal))
  expect(parts.facts(run)).toMatchObject({ hasWorkspace: true, sandboxReady: false })
  const status: SandboxStatus = await clock.until(tools.sandboxes.status())
  expect(status).toEqual({
    docker: { ready: false, reason: 'Docker isn’t running.' },
    local: { ready: false, reason: expect.stringContaining('confine'), note: null },
    desk: { ready: false, reason: expect.stringContaining('screen with a browser') },
    desktop: { ready: false, reason: expect.stringContaining('Linux desktop') },
  })
  expect(JSON.stringify(status)).not.toContain(home)
  expect(tools.sandboxes.localOffer(true).ready).toBe(false)
  parts.close!()
})

test('a stop that Docker doesn’t answer is unconfirmed after ten seconds, and its row stays open', async () => {
  const { parts, place, begin, call, workspace, docker, clock, db } = live()
  place({ workspace })
  await clock.until(parts.cleanUp())
  await clock.pass(1000)
  docker.program = () => ({ ms: Infinity, code: 0, output: [] })
  const run = begin('run-1')
  const before = docker.started.length
  const running = call(run, 'shell', { command: 'sleep 1000' }).catch(() => undefined)
  while (docker.started.length === before) await clock.pass(5)
  docker.mode = () => 'hang'
  const began = clock.time
  expect(await clock.until(parts.stopSandboxes('run-1'))).toBe('unconfirmed')
  // The made-up clock goes on in steps, larger ones on a busy computer.
  expect(clock.time - began).toBeLessThan(12_000)
  expect(rows(db, 'SELECT 1 FROM score_sandboxes WHERE gone_at IS NULL')).toHaveLength(1)
  docker.mode = () => 'ok'
  await running
  parts.close!()
})
