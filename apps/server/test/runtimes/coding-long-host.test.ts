import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import fc from 'fast-check'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { PROJECT_SETTINGS_BUT_COPIES } from '../../src/runtimes/coding/asks/protected.ts'
import { HELD_MS, ClaudeHost, SETTLE_MS } from '../../src/runtimes/coding/long-work/host.ts'
import { OwnAgents } from '../../src/runtimes/coding/long-work/own-agents.ts'
// @ts-expect-error: plain JavaScript without a declaration of its own
import { createFrameHandler } from '../../src/runtimes/coding/supervisor-frames.mjs'
import {
  FakeSupervisor,
  finishCleanly,
  setup,
  setupSocketTestLifecycle,
} from './coding-socket-helpers.ts'

// LW-2, second review: what the host waits for, and which of the program's own agents it hears.

let dir: string
beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'score-host-')))
})
afterEach(() => {
  vi.useRealTimers()
  rmSync(dir, { recursive: true, force: true })
})

/** A host whose program did everything of its first message. */
function rested(write: (text: string) => boolean) {
  const host = new ClaudeHost({ asker: null })
  const { uuid } = JSON.parse(host.first('go')) as { uuid: string }
  const seen = { closed: false }
  host.attach({ write, end: () => (seen.closed = true) })
  const life = (id: string, state: string) =>
    host.record({ type: 'command_lifecycle', command_uuid: id, state })
  const now = (state: string) =>
    host.record({ type: 'system', subtype: 'session_state_changed', state })
  life(uuid, 'started')
  return {
    ...{ host, seen, life, now },
    rest: () => {
      host.result()
      life(uuid, 'completed')
      now('idle')
    },
  }
}
const idOf = (text: string) => (JSON.parse(text) as { uuid: string }).uuid

test('LW2-i: a message that the program never says it has isn’t waited for, and isn’t called read', () => {
  vi.useFakeTimers()
  const { host, seen, rest } = rested(() => true)
  const read = vi.fn()
  expect(host.say('lost on the way', read)).toBe(true)
  rest()
  vi.advanceTimersByTime(HELD_MS - 1)
  expect(seen.closed).toBe(false)
  vi.advanceTimersByTime(1 + SETTLE_MS)
  expect(seen.closed).toBe(true)
  expect(read).not.toHaveBeenCalled()
})

test('one that it has is waited for, however long the step before it takes', () => {
  vi.useFakeTimers()
  const written: string[] = []
  const { host, seen, life, now, rest } = rested((text) => written.push(text) > 0)
  const read = vi.fn()
  host.say('for later', read)
  life(idOf(written[0]!), 'queued')
  rest()
  vi.advanceTimersByTime(HELD_MS * 100)
  expect(seen.closed).toBe(false)
  now('running')
  life(idOf(written[0]!), 'started')
  expect(read).toHaveBeenCalledOnce()
  host.result()
  life(idOf(written[0]!), 'completed')
  now('idle')
  vi.advanceTimersByTime(SETTLE_MS)
  expect(seen.closed).toBe(true)
})

test('one that nobody took isn’t sent, so it stays with the next turn', () => {
  vi.useFakeTimers()
  const { host, seen, rest } = rested(() => false)
  expect(host.say('nobody there')).toBe(false)
  rest()
  vi.advanceTimersByTime(SETTLE_MS)
  expect(seen.closed).toBe(true)
})

test('LW2-i: whatever is written before the program runs reaches it, whole and in order', () => {
  fc.assert(
    fc.property(fc.array(fc.string({ minLength: 1 })), fc.nat(10), fc.nat(10), (pieces, a, b) => {
      const got: string[] = []
      const ctx = {
        ...{ phase: 'connecting', spec: { long: true, deadline: 'none' }, now: () => 0, deps: {} },
        ...{ cgroup: { path: '/x', prepare: () => null }, send: () => undefined },
        input: {
          write: (data: Buffer) => got.push(data.toString()),
          end: () => got.push('END'),
        },
        startCli: () => (ctx.phase = 'running'),
      }
      const handle = createFrameHandler(ctx)
      const [welcome, go] = [Math.min(a, b, pieces.length), Math.min(Math.max(a, b), pieces.length)]
      const send = (frame: object) => handle(JSON.stringify(frame))
      for (let n = 0; n <= pieces.length; n += 1) {
        if (n === welcome) send({ t: 'welcome' })
        if (n === go) send({ t: 'go' })
        if (n < pieces.length) send({ t: 'in', data: Buffer.from(pieces[n]!).toString('base64') })
      }
      send({ t: 'in-end' })
      expect(got).toEqual([...pieces.map((one) => Buffer.from(one).toString()), 'END'])
    }),
  )
})

setupSocketTestLifecycle()

test.each([true, false])('more output than an ordinary turn may write (long: %s)', async (long) => {
  const { server } = await setup({ maxStreamBytes: 100, maxRunBytes: 100 })
  const records: string[] = []
  const handlers = { onStdoutRecord: (text: string) => void records.push(text) }
  const expected = { launch: 'L1', generation: 1, specHash: 'h', handlers, long }
  const { token, session } = server.expect(expected)
  const sup = new FakeSupervisor(server.path)
  sup.hello('L1', token)
  await vi.waitFor(() => expect(sup.has('welcome')).toBe(true))
  const line = 'x'.repeat(80)
  sup.out('stdout', 1, `${line}\n`)
  sup.out('stdout', 2, `${line}\n`)
  if (!long) {
    await vi.waitFor(() => expect(sup.has('stop')).toBe(true))
    sup.socket.destroy()
    return
  }
  expect(await finishCleanly(sup, session, 2)).toMatchObject({ kind: 'ended', reasons: [] })
  expect(records).toEqual([line, line])
})

// ---- own agents

const started = (id: string, more = {}) => ({
  ...{ type: 'system', subtype: 'task_started', task_type: 'local_agent' },
  ...{ task_id: id, description: `the ${id}`, tool_use_id: `call-${id}`, ...more },
})
const call = (id: string, input: object) => ({
  type: 'assistant',
  message: { content: [{ type: 'tool_use', id: `call-${id}`, name: 'Agent', input }] },
})
const copyOf = (id: string) => join(dir, '.claude', 'worktrees', `agent-${id}`)

test('LW2-j: an own agent works in its copy, else where the one that started it does; anything odd is unknown', () => {
  const agents = new OwnAgents(dir)
  mkdirSync(copyOf('a'), { recursive: true })
  for (const record of [
    started('a'),
    started('b', { parent_task_id: 'a', spawn_depth: 2 }),
    started('c'),
    call('d', { isolation: 'worktree' }),
    started('d'),
    started('e', { spawn_depth: 2 }),
    started('f', { parent_task_id: 'gone' }),
    started('g', { parent_task_id: 'g' }),
    started('h'),
  ])
    agents.record(record)
  symlinkSync(dir, copyOf('h'))
  expect(agents.of('a')).toEqual({ id: 'a', name: 'the a', folder: copyOf('a'), own: true })
  expect(agents.of('b')).toEqual({ id: 'b', name: 'the b', folder: copyOf('a'), own: true })
  expect(agents.of('c')).toEqual({ id: 'c', name: 'the c', folder: dir, own: false })
  // Told to have a copy that isn't there; not said whose it is; of an unknown one; its own; a link; never heard of.
  for (const id of ['d', 'e', 'f', 'g', 'h', 'z', '../a']) expect(agents.of(id), id).toBeNull()
})

/** As in a .gitignore, which these rules follow. */
const matches = (pattern: string, name: string) =>
  new RegExp(
    `^${pattern.replaceAll('.', '\\.').replaceAll('*', '[^/]*').replaceAll('?', '[^/]').replaceAll('[!', '[^')}$`,
  ).test(name)
test('LW2-k: long work leaves open only the copies in .claude, and nothing else in it', () => {
  const inside = PROJECT_SETTINGS_BUT_COPIES.filter((one) => /^\/\*\*\/\.claude\/[^/]*$/.test(one))
  const closed = (name: string) =>
    inside.some((one) => matches(one.slice('/**/.claude/'.length), name))
  const near = fc
    .tuple(fc.nat(9), fc.string({ unit: fc.constantFrom(...'worktesx.-1'), maxLength: 4 }))
    .map(([n, more]) => 'worktrees'.slice(0, n) + more)
  const other = fc.stringMatching(/^[^/\s]+$/)
  fc.assert(
    fc.property(fc.oneof(near, other), (name) => {
      fc.pre(name !== '')
      expect(closed(name)).toBe(name !== 'worktrees')
    }),
    { numRuns: 500 },
  )
  for (const name of ['settings.json', 'skills', 'worktree', 'worktrees2', 'w'])
    expect(closed(name), name).toBe(true)
  // What is below a closed name is closed too, and the other settings are as ever.
  for (const one of inside) expect(PROJECT_SETTINGS_BUT_COPIES).toContain(`${one}/**`)
  expect(PROJECT_SETTINGS_BUT_COPIES).toEqual(
    expect.arrayContaining(['/**/.mcp.json', '/**/.codex', '/**/.codex/**']),
  )
})
