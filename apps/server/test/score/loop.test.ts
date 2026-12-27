import { readFileSync } from 'node:fs'
import { expect, test } from 'vitest'
import type { FakeStep } from '../../src/runtimes/score/fake-provider.ts'
import { buildSystem } from '../../src/runtimes/score/prompt.ts'
import {
  LIMITS,
  ModelError,
  TurnError,
  type ModelEvent,
  type ModelProvider,
} from '../../src/runtimes/score/types.ts'
import {
  FakeClock,
  finish,
  MemoryStore,
  muse,
  play,
  say,
  StoreBroke,
  targets,
  type Logged,
} from './loop-helpers.ts'

const ops = (log: Logged[]) => log.map((e) => e.op)
const good = [say('fine'), finish()]
const failed = (code: string) => ({ status: 'failed', code, leftOutTurns: 0 })
const cancelled = { status: 'cancelled', code: null, leftOutTurns: 0 }

test('a turn in order, with one history, one row and one commit', async () => {
  const { end, store, fake } = await play([[muse('hm'), say(''), say('a'), say('b'), finish()]], {
    spec: { persona: 'Kind', instructions: 'Be brief', effort: 'high' },
  })
  expect(end).toEqual({ status: 'completed', code: null, leftOutTurns: 0 })
  expect(ops(store.log)).toEqual(
    'spend history begin began stream think show show commit'.split(' '),
  )
  expect(store.log.at(-1)).toEqual({ op: 'commit', n: 1, text: 'ab', usage: null })
  expect(fake.requests[0]).toMatchObject({
    model: 'm1',
    system: buildSystem({ persona: 'Kind', instructions: 'Be brief' }),
    messages: [{ role: 'user', parts: [{ kind: 'text', text: 'hello' }] }],
    tools: [],
    maxOutputTokens: LIMITS.maxOutputTokens,
    effort: 'high',
    replay: null,
  })
})

const call = { callId: 'c', name: 'x', args: {} }
test.each<[string, FakeStep[], string]>([
  ['stop without text', [muse('hm'), finish()], 'incomplete'],
  ['stop with only blank space', [say(' \n'), finish()], 'incomplete'],
  ['length', [say('a'), finish('length')], 'output_limit'],
  ['refused', [say('a'), finish('refused')], 'refused'],
  ['tool_calls', [finish('tool_calls')], 'protocol'],
  ['a call beside stop', [say('a'), finish('stop', [call])], 'protocol'],
])('a finished reply that is no answer is stored and fails: %s', async (_, script, code) => {
  const { end, store } = await play([script], { spec: { targets: targets(null, null) } })
  expect(end).toEqual(failed(code))
  expect(store.count('commit')).toBe(1)
  expect(store.count('stream')).toBe(1)
  expect(store.ends).toEqual([])
})

test('nothing is read after finish, and the call is let go', async () => {
  const { end, store, fake } = await play([[...good, say('more'), { hang: true }]])
  expect(end?.status).toBe('completed')
  expect(store.shown).toBe('fine')
  expect(fake.requests[0]!.signal.aborted).toBe(true)
})

test('a stream that just ends is incomplete, also after text', async () => {
  const { end, store } = await play([[say('half')]])
  expect(end).toEqual(failed('incomplete'))
  expect(store.ends).toEqual(['failed:incomplete'])
})

test('which calls cost nothing', async () => {
  const scripts: FakeStep[][] = [
    [{ fail: 'rate_limit' }],
    [{ fail: 'network' }],
    [muse('hm'), { fail: 'network' }],
    [{ fail: 'timeout' }],
    good,
  ]
  const { end, store } = await play(scripts, { spec: { targets: targets(null, null) } })
  expect(end?.status).toBe('completed')
  expect(store.ends).toEqual([
    'rejected:rate_limit',
    'rejected:network',
    'failed:network',
    'failed:timeout',
  ])
})

const throwing = (error: unknown): ModelProvider => ({
  stream: () => {
    throw error
  },
  listModels: async () => [],
})
test('a value that is no ModelError is protocol, and is not tried again', async () => {
  const { end, store } = await play([], {
    spec: { targets: targets(null, null) },
    provider: () => throwing('odd'),
  })
  expect(end).toEqual(failed('protocol'))
  expect(store.ends).toEqual(['failed:protocol'])
})

test('a target without a key ends the turn without a row, also as a fallback', async () => {
  const noKey = () => {
    throw new TurnError('no_key')
  }
  const first = await play([good], { spec: { targets: targets(null, null) }, provider: noKey })
  expect(first.end).toEqual(failed('no_key'))
  expect(first.store.count('begin')).toBe(0)
  const second = await play([[{ fail: 'model_unavailable' }], good], {
    spec: { targets: targets(null, null, null) },
    provider: (id, fake) => (id === 'p2' ? noKey() : fake),
  })
  expect(second.end).toEqual(failed('no_key'))
  expect(second.store.count('begin')).toBe(1)
})

test.each([
  ['over', 'spend_cap'],
  ['unknown', 'spend_unknown'],
] as const)('spend %s between two tries: no further call', async (answer, code) => {
  const { end, store } = await play([[{ fail: 'overloaded' }], good], {
    store: new MemoryStore({ spends: ['ok', answer] }),
  })
  expect(end).toEqual(failed(code))
  expect(store.count('begin')).toBe(1)
})

test('Retry-After of 60 s is waited for; of 61 s goes to the next model at once', async () => {
  const run = (retryAfterMs: number) =>
    play([[{ fail: 'rate_limit', retryAfterMs }], good], {
      spec: { targets: targets(null, null) },
    })
  const minute = await run(60_000)
  // Beside the 30 minutes and the wait itself: one limit per event that was waited for.
  const { turnMs, firstEventMs, silenceMs } = LIMITS
  expect(minute.clock.waits).toEqual([turnMs, firstEventMs, 60_000, firstEventMs, silenceMs])
  expect(minute.fake.requests.map((r) => r.model)).toEqual(['m1', 'm1'])
  const longer = await run(61_000)
  expect(longer.clock.waits).toEqual([turnMs, firstEventMs, firstEventMs, silenceMs])
  expect(longer.fake.requests.map((r) => r.model)).toEqual(['m1', 'm2'])
})

/** A clock that never moves: when the turn waits for something, the person presses Stop. */
function stopWhenIdle(stop: AbortController): FakeClock {
  const clock = new FakeClock()
  clock.step = () => {
    const first = !stop.signal.aborted
    stop.abort()
    return first
  }
  return clock
}

test('Stop in a wait, before the first event, after text, and before the turn', async () => {
  const waiting = new AbortController()
  const clock = stopWhenIdle(waiting)
  const clockStop = await play([[{ fail: 'overloaded', retryAfterMs: 50_000 }], good], {
    clock,
    spec: { signal: waiting.signal },
  })
  expect(clockStop.end).toEqual(cancelled)
  expect(clockStop.store.ends).toEqual(['rejected:overloaded'])
  expect(clock.waits).toEqual([LIMITS.turnMs, LIMITS.firstEventMs, 50_000])
  expect(clock.time).toBe(0)

  for (const script of [[{ hang: true }], [say('a'), { hang: true }]] as FakeStep[][]) {
    const during = new AbortController()
    const { end, store } = await play([script], {
      clock: stopWhenIdle(during),
      spec: { signal: during.signal },
    })
    expect(end).toEqual(cancelled)
    expect(store.ends).toEqual(['cancelled:null'])
  }

  const { end, store } = await play([good], { spec: { signal: AbortSignal.abort() } })
  expect(end).toEqual(cancelled)
  expect(store.log).toEqual([])
})

test('Stop or the 30 minutes while the row of a call is stored: nothing is sent, and the call is rejected', async () => {
  const stop = new AbortController()
  // 0 spend, 1 history, 2 begin
  const store = new MemoryStore({ before: (call) => call === 2 && stop.abort() })
  const stopped = await play([good], { store, spec: { signal: stop.signal } })
  expect(stopped.end).toEqual(cancelled)
  expect(store.ends).toEqual(['rejected:null'])

  const clock = new FakeClock()
  const slow = new MemoryStore({ before: (call) => call === 2 && (clock.time = LIMITS.turnMs) })
  const late = await play([good], { store: slow, clock })
  expect(late.end).toEqual(failed('turn_timeout'))
  expect(slow.ends).toEqual(['rejected:null'])
  expect([...stopped.fake.requests, ...late.fake.requests]).toEqual([])
})

test('each model is asked for a reply that fits its own window', async () => {
  const { fake } = await play([[{ fail: 'model_unavailable' }], good], {
    spec: { targets: targets(4000, null) },
  })
  expect(fake.requests.map((request) => request.maxOutputTokens)).toEqual([1000, 8192])
})

test('Stop while the reply is being committed: it stays completed', async () => {
  const stop = new AbortController()
  // 0 spend, 1 history, 2 begin, 3 show, 4 commit
  const store = new MemoryStore({ before: (call) => call === 4 && stop.abort() })
  const { end } = await play([good], { store, spec: { signal: stop.signal } })
  expect(stop.signal.aborted).toBe(true)
  expect(end?.status).toBe('completed')
})

test('Stop and the 30 minutes end a call whose provider ignores its signal', async () => {
  const deaf: ModelProvider = {
    stream: () => ({
      [Symbol.asyncIterator]: () => ({
        next: () => new Promise<IteratorResult<ModelEvent>>(() => {}),
        return: () => new Promise<IteratorResult<ModelEvent>>(() => {}),
      }),
    }),
    listModels: async () => [],
  }
  // It goes on thinking, so only the 30 minutes can end it: a silent one is ended much earlier (loop-silence.test.ts).
  const clock = new FakeClock()
  const busy: ModelProvider = {
    ...deaf,
    stream: () => ({
      [Symbol.asyncIterator]: () => ({
        next: async () => {
          await clock.sleep(LIMITS.silenceMs - 1, new AbortController().signal)
          return { done: false as const, value: { kind: 'thinking' as const, text: 'hm ' } }
        },
        return: () => new Promise<IteratorResult<ModelEvent>>(() => {}),
      }),
    }),
  }
  const late = await play([], {
    clock,
    provider: () => busy,
    spec: { targets: targets(null, null) },
  })
  expect(late.end).toEqual(failed('turn_timeout'))
  expect(late.store.ends).toEqual(['failed:null'])
  expect(late.clock.time).toBe(LIMITS.turnMs)
  const stop = new AbortController()
  const stopped = await play([], {
    clock: stopWhenIdle(stop),
    provider: () => deaf,
    spec: { signal: stop.signal },
  })
  expect(stopped.end).toEqual(cancelled)
})

test('an error of the store rejects, aborts the call and makes no other', async () => {
  const broken = new StoreBroke()
  const store = new MemoryStore({
    before: (call) => {
      if (call === 3) throw broken
    },
  })
  const { end, error, fake } = await play([[say('a'), { hang: true }], good], { store })
  expect(end).toBeNull()
  expect(error).toBe(broken)
  expect(fake.requests).toHaveLength(1)
  expect(fake.requests[0]!.signal.aborted).toBe(true)
  expect(store.ends).toEqual([])
})

test('exactly 1 MB of text passes and one byte more does not, whatever the characters', async () => {
  // 12 bytes; cut so that the last character arrives in two halves.
  const pieces = ['aaé', '€', '😀'.slice(0, 1), '😀'.slice(1), 'b']
  expect(Buffer.byteLength(pieces.join(''))).toBe(12)
  const block = pieces.join('').repeat(5000)
  const whole = Math.floor(LIMITS.replyBytes / 60_000) - 1
  const rest = LIMITS.replyBytes - whole * 60_000 - 12
  const text = [...Array<string>(whole).fill(block), ...pieces, 'c'.repeat(rest)]
  const exact = await play([[...text.map(say), finish()]])
  expect(exact.end?.status).toBe('completed')
  expect(Buffer.byteLength(exact.store.shown)).toBe(LIMITS.replyBytes)

  const { end, store, fake } = await play([[...text.map(say), say('d'), finish()], good])
  expect(end).toEqual(failed('output_limit'))
  expect(store.ends).toEqual(['failed:null'])
  expect(store.shown).toBe(exact.store.shown)
  expect(fake.requests).toHaveLength(1)
  expect(fake.requests[0]!.signal.aborted).toBe(true)
})

const past = (turns: number) =>
  Array.from({ length: turns }, (_, i) => [
    { seq: 2 * i, turnId: `t${i}`, role: 'user' as const, text: `q${i}` },
    { seq: 2 * i + 1, turnId: `t${i}`, role: 'assistant' as const, text: `a${i}` },
  ]).flat()

test('context_full: once more with the newer half, never with another model', async () => {
  const tooMuch: FakeStep[] = [{ fail: 'context_full' }]
  const spec = { targets: targets(null, null) }
  const ok = await play([tooMuch, good], { spec, store: new MemoryStore({ entries: past(5) }) })
  expect(ok.end).toEqual({ status: 'completed', code: null, leftOutTurns: 3 })
  expect(ok.fake.requests.map((r) => r.messages.length)).toEqual([11, 5])
  const twice = await play([tooMuch, tooMuch, good], {
    spec,
    store: new MemoryStore({ entries: past(5) }),
  })
  expect(twice.end).toEqual({ status: 'failed', code: 'context_full', leftOutTurns: 3 })
  const none = await play([tooMuch, good], { spec })
  expect(none.end).toEqual(failed('context_full'))
  expect(none.fake.requests).toHaveLength(1)
})

test('after a smaller request a fallback without room for old turns is still asked', async () => {
  const { end, fake } = await play(
    [[{ fail: 'context_full' }], [{ fail: 'model_unavailable' }], good],
    {
      spec: { targets: targets(null, 100) },
      store: new MemoryStore({
        entries: past(3).map((entry) => ({ ...entry, text: 'x'.repeat(300) })),
      }),
    },
  )
  expect(end).toEqual({ status: 'completed', code: null, leftOutTurns: 3 })
  expect(fake.requests.map((r) => r.messages.length)).toEqual([7, 3, 1])
})

test('an input longer than the whole window makes no call', async () => {
  const { end, store } = await play([good], {
    spec: { input: 'x'.repeat(301), targets: targets(100, null) },
  })
  expect(end).toEqual(failed('context_full'))
  expect(store.count('begin')).toBe(0)
})

test('a ModelError keeps its code after text, and is final', async () => {
  const provider: ModelProvider = {
    async *stream() {
      yield { kind: 'text', text: 'a' }
      throw new ModelError('overloaded', { status: 503 })
    },
    listModels: async () => [],
  }
  const { end, store } = await play([], { provider: () => provider })
  expect(end).toEqual(failed('overloaded'))
  // A reply had begun, so its cost is not known.
  expect(store.ends).toEqual(['failed:overloaded'])
})

test('the system text leaves out empty parts', () => {
  const bare = buildSystem({ persona: ' ', instructions: '' })
  expect(bare).not.toContain('#')
  const full = buildSystem({ persona: 'P text', instructions: 'I text' })
  expect(full).toBe(`${bare}\n\n# Persona\n\nP text\n\n# Instructions\n\nI text`)
})

test('the loop imports only its own pure parts, and none of them has an effect', () => {
  const files = ['loop', 'read-reply', 'retry', 'prompt', 'context', 'tool-pairs']
  files.push('make-room', 'compact', 'compaction-plan', 'picture-rules', 'held-pictures')
  const allowed = ['./types.ts', ...files.map((file) => `./${file}.ts`)]
  // Takes keys out of a text, and does nothing else.
  allowed.push('../../redact-keys.ts')
  for (const file of files) {
    const source = readFileSync(
      new URL(`../../src/runtimes/score/${file}.ts`, import.meta.url),
      'utf8',
    )
    for (const [, from] of source.matchAll(/(?:from|import)\s*\(?\s*['"]([^'"]+)['"]/g))
      expect(allowed).toContain(from)
    expect(source).not.toMatch(
      /\b(?:fetch|Date|performance|process|console|setTimeout|setInterval|setImmediate|AbortSignal\.timeout)\b/,
    )
  }
})
