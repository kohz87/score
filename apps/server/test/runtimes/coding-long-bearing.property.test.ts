import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { LongWorkSchema } from '@score/contract'
import fc from 'fast-check'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { claudeLong } from '../../src/runtimes/coding/long-work/claude-long.ts'
import { each } from '../../src/runtimes/coding/long-work/each.ts'
import { ClaudeHost } from '../../src/runtimes/coding/long-work/host.ts'
import { OwnAgents } from '../../src/runtimes/coding/long-work/own-agents.ts'
import { BackgroundPlaces } from '../../src/runtimes/coding/long-work/slots.ts'
import { WorkState } from '../../src/runtimes/coding/long-work/work-state.ts'
import { WorkKeeper } from '../../src/runtimes/coding/long-work/work-store.ts'
import { beforeEachHarness, errors, home, runs, say } from './coding-units-runtime-helpers.ts'
import { allEnded, begin, nothingLeft, running, text } from './coding-long-helpers.ts'

// LW2-m: whatever the program writes, and whatever became of Score's own files, no record of a long turn throws: that would end
// the server and not the turn.

let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'score-bear-'))
})
afterEach(() => {
  vi.useRealTimers()
  rmSync(dir, { recursive: true, force: true })
})

const id = fc.constantFrom('a', 'b', 'c', '', '../a', '__proto__', 'constructor', 'x'.repeat(300))
const odd = fc.oneof(id, fc.jsonValue({ maxDepth: 2 }))
const maybe = <T>(one: fc.Arbitrary<T>) =>
  fc.oneof({ weight: 5, arbitrary: one }, { weight: 1, arbitrary: odd })
const input = fc.record(
  {
    ...{
      command: maybe(id),
      run_in_background: maybe(fc.boolean()),
      isolation: fc.constant('worktree'),
    },
  },
  { requiredKeys: [] },
)
const block = fc.record(
  {
    type: fc.constantFrom('tool_use', 'tool_result', 'text'),
    ...{ id: maybe(id), tool_use_id: maybe(id), name: maybe(fc.constantFrom('Bash', 'Agent')) },
    ...{ input: maybe(input), is_error: maybe(fc.boolean()), content: odd },
  },
  { requiredKeys: ['type'] },
)
const SUBTYPES = [
  ...['task_started', 'task_progress', 'task_updated', 'task_notification', 'init'],
  ...['background_tasks_changed', 'session_state_changed'],
]
const system = fc.record(
  {
    ...{ type: fc.constant('system'), subtype: fc.constantFrom(...SUBTYPES) },
    ...{ task_id: maybe(id), tool_use_id: maybe(id), parent_task_id: maybe(id) },
    task_type: maybe(fc.constantFrom('local_bash', 'local_agent')),
    ...{ is_backgrounded: maybe(fc.boolean()), description: maybe(fc.string()) },
    status: maybe(fc.constantFrom('completed', 'killed', 'running', 'constructor')),
    patch: maybe(fc.record({ status: maybe(fc.constantFrom('completed', '__proto__')) })),
    tasks: maybe(fc.array(fc.record({ task_id: maybe(id), task_type: fc.constant('local_bash') }))),
    state: maybe(fc.constantFrom('running', 'requires_action', 'idle')),
    ...{ output_file: maybe(id), summary: maybe(fc.string()), spawn_depth: maybe(fc.nat(3)) },
    usage: maybe(fc.record({ total_tokens: maybe(fc.nat()), tool_uses: maybe(fc.nat()) })),
  },
  { requiredKeys: ['type', 'subtype'] },
)
const said = fc.record(
  {
    type: fc.constantFrom('assistant', 'user'),
    message: maybe(fc.record({ content: maybe(fc.array(maybe(block), { maxLength: 4 })) })),
    tool_use_result: fc.oneof(
      odd,
      fc.record({ backgroundTaskId: id, backgroundOutputPath: id }),
      fc.record({ task: fc.record({ id, subject: fc.string() }) }),
      fc.record({
        ...{ success: fc.constant(true), taskId: id },
        statusChange: fc.record({ to: fc.constantFrom('completed', 'constructor', 'deleted') }),
      }),
    ),
  },
  { requiredKeys: ['type'] },
)
const asks = fc.record({
  ...{ type: fc.constantFrom('control_request', 'control_cancel_request'), request_id: maybe(id) },
  request: maybe(
    fc.record(
      {
        ...{ subtype: fc.constant('can_use_tool'), tool_name: fc.constant('Bash'), input },
        ...{ tool_use_id: id, agent_id: maybe(id) },
      },
      { requiredKeys: ['subtype', 'tool_name', 'input', 'tool_use_id'] },
    ),
  ),
})
const life = fc.record({
  ...{ type: fc.constant('command_lifecycle'), command_uuid: maybe(id) },
  state: fc.constantFrom('queued', 'started', 'completed', 'cancelled'),
})
const record = fc.oneof(system, said, asks, life, odd)
const FOLDER = ['gone', 'closed to Score', 'there'] as const
const steps = fc.array(
  fc.oneof(
    { weight: 6, arbitrary: record },
    { weight: 1, arbitrary: fc.constantFrom(...FOLDER).map((folder) => ({ folder })) },
  ),
  {
    maxLength: 25,
  },
)

test('LW2-m: any record in any order, with the folder gone at any moment: nothing throws', async () => {
  vi.useFakeTimers()
  let n = 0
  await fc.assert(
    fc.asyncProperty(steps, fc.boolean(), async (all, fails) => {
      n += 1
      const path = join(dir, `${n}`)
      const places = new BackgroundPlaces(path)
      const own = new OwnAgents(dir)
      const state = new WorkState('run')
      const boom = () => {
        throw new Error('made up')
      }
      const keeper = new WorkKeeper('run', {
        submit: fails ? boom : () => Promise.resolve(),
        onError: () => undefined,
      })
      const host = new ClaudeHost({
        asker: fails ? boom : () => Promise.resolve({ behavior: 'allow' }),
        sender: fails ? boom : (agent) => own.of(agent),
      })
      host.first('go')
      host.attach({ write: fails ? boom : () => true, end: fails ? boom : () => undefined })
      host.say('more', boom)
      for (const one of all) {
        const folder = (one as { folder?: string } | null)?.folder
        if (folder !== undefined) {
          if (existsSync(path)) chmodSync(path, folder === 'closed to Score' ? 0 : 0o700)
          if (folder === 'gone') rmSync(path, { recursive: true, force: true })
          else if (folder === 'there') mkdirSync(path, { recursive: true })
          continue
        }
        // Each by itself: what holds them together would hide which one it was.
        places.record(one)
        own.record(one)
        state.record(one, '2026-01-01T00:00:00.000Z')
        keeper.record(one)
        host.record(one)
        LongWorkSchema.parse(state.value('2026-01-01T00:00:00.000Z'))
      }
      host.result()
      await vi.advanceTimersByTimeAsync(60_000)
      host.end()
      keeper.end()
      places.close()
      expect(existsSync(path)).toBe(false)
    }),
    { numRuns: 300 },
  )
}, 60_000)

test('what holds the steps of a record together does each, whichever throws, and the reading goes on', () => {
  fc.assert(
    fc.property(fc.array(fc.boolean(), { maxLength: 6 }), fc.boolean(), (throwing, deaf) => {
      const [done, told]: [number[], unknown[]] = [[], []]
      const act = (n: number) => () => {
        done.push(n)
        if (throwing[n]) throw new Error(`${n}`)
      }
      each(
        (error) => {
          told.push(error)
          if (deaf) throw error
        },
        ...throwing.map((_, n) => act(n)),
      )
      expect(done).toEqual(throwing.map((_, n) => n))
      expect(told).toHaveLength(throwing.filter(Boolean).length)
    }),
  )
  const seen: unknown[] = []
  const parser = claudeLong.createParser(
    { cwd: dir },
    {
      record: (value) =>
        each(
          undefined,
          () => seen.push(value),
          () => JSON.parse('{'),
        ),
      result: () => undefined,
    },
  )
  parser.parse('{"type":"system","subtype":"init"}')
  parser.parse('no json')
  expect(seen).toHaveLength(2)
})

test('a place that couldn’t be given back counts as taken, and is given back later', () => {
  const path = join(dir, 'places')
  const places = new BackgroundPlaces(path)
  const over = (call: string) => ({
    type: 'system',
    subtype: 'task_notification',
    tool_use_id: call,
  })
  // As the hook makes them.
  for (const [n, call] of ['a', 'b'].entries()) writeFileSync(join(path, `place-${n}`), call)
  chmodSync(path, 0)
  places.record(over('a'))
  chmodSync(path, 0o700)
  expect(readdirSync(path)).toEqual(['place-0', 'place-1'])
  places.record(over('another'))
  expect(readdirSync(path)).toEqual(['place-1'])
  // Closed also when it can't be read, and twice.
  chmodSync(path, 0)
  places.close()
  places.close()
  expect(existsSync(path)).toBe(false)
})

test('in the whole of Score: the folder goes while a command runs, and the turn ends as ever', async () => {
  await beforeEachHarness()
  try {
    await begin()
    await say('@coder [long:background]')
    await running('bg1')
    const folder = join(home, 'coding', 'coder')
    const places = readdirSync(folder).filter((name) => name.startsWith('places-'))
    expect(places).toHaveLength(1)
    rmSync(join(folder, places[0]!), { recursive: true })
    await allEnded()
    expect(runs()).toMatchObject([{ status: 'completed', error: null }])
    expect(text()).toContain('ended.')
    expect(errors).toEqual([])
  } finally {
    await nothingLeft()
  }
}, 30_000)
