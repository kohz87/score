import {
  APP_JSON_DEPTH_MAX,
  APP_MESSAGES_MAX,
  APP_MESSAGES_WITHIN_MS,
  APP_PROMPT_MAX,
  type AppMessageIn,
} from '@score/contract'
import fc from 'fast-check'
import { expect, expectTypeOf, test } from 'vitest'
import {
  BAD_MAX,
  checkMessage,
  FLOOD_MAX,
  freshBudget,
  type Act,
  type Budget,
} from './app-messages.ts'

const loop: Record<string, unknown> = { type: 'save' }
loop.state = loop
const deep = (levels: number) => {
  let value: unknown = 1
  for (let at = 0; at < levels; at++) value = [value]
  return value
}
/** Tiny to send; written out, two to the power of forty. */
const doubled = () => {
  let value: unknown = 1
  for (let at = 0; at < 40; at++) value = [value, value]
  return value
}
const HOSTILE: unknown[] = [
  loop,
  { type: 'save', state: new Array(4_000_000_000) },
  { type: 'save', state: doubled() },
  { type: 'save', state: deep(50_000) },
  { type: 'save', state: 'x'.repeat(70_000) },
  { type: 'save', state: 1n },
  { type: 'save', state: new ArrayBuffer(8) },
  { type: 'save', state: new Map([[1, 2]]) },
  { type: 'save', state: () => 1 },
  { type: 'save' },
  { type: 'save', state: 1, app: 'other' },
  { type: 'ask', id: 'a', prompt: 'x', chat: 'room-1' },
  { type: 'ask', id: 'a', prompt: 'x', url: 'https://example.com' },
  { type: 'ask', id: '', prompt: 'x' },
  { type: 'ask', id: 'a', prompt: 'x'.repeat(APP_PROMPT_MAX + 1) },
  { type: 'ready', n: 1 },
  { type: 'delete' },
  { type: 'pong', n: 5 },
  { type: 'ping', n: 1 },
  {
    get type(): string {
      throw new Error('mine')
    },
  },
  new Proxy(
    {},
    { ownKeys: () => ['type'], getOwnPropertyDescriptor: () => undefined, get: () => 1 },
  ),
  undefined,
  null,
  'ready',
  7,
  [],
]
const hostile = fc.oneof(fc.constantFrom(...HOSTILE), fc.anything({ withBigInt: true, withMap: true, withTypedArray: true, withNullPrototype: true })) // prettier-ignore
const good: fc.Arbitrary<AppMessageIn> = fc.oneof(
  fc.constant({ type: 'ready' as const }),
  fc.record({ type: fc.constant('save' as const), state: fc.jsonValue() as fc.Arbitrary<never> }),
  fc.record({
    type: fc.constant('ask' as const),
    id: fc.string({ minLength: 1, maxLength: 9 }),
    prompt: fc.constantFrom('x', 'Sum this up'),
  }),
)

test('U3-4a: an act is one of three kinds', () => {
  expectTypeOf<Act['type']>().toEqualTypeOf<'ready' | 'save' | 'ask'>()
  expectTypeOf<keyof Extract<Act, { type: 'ask' }>>().toEqualTypeOf<'type' | 'id' | 'prompt'>()
  expectTypeOf<keyof Extract<Act, { type: 'save' }>>().toEqualTypeOf<'type' | 'state'>()
})

test('U3-4a: whatever comes, nothing is thrown, and only what the contract knows becomes an act', () => {
  for (const raw of HOSTILE)
    expect(checkMessage(raw, freshBudget(0), 0).found, String(typeof raw)).toEqual({ is: 'dropped' }) // prettier-ignore
  // A name that means something to JavaScript is only a name, and doesn't come through.
  for (const raw of [
    '{"type":"ready","__proto__":{"type":"save"}}',
    '{"type":"save","state":{"__proto__":{"a":1}}}',
  ]) {
    const { found } = checkMessage(JSON.parse(raw), freshBudget(0), 0)
    if (found.is === 'act') expect(Object.getPrototypeOf(found.act)).toBe(Object.prototype)
  }
  expect(({} as { a?: number }).a).toBeUndefined()
  fc.assert(
    fc.property(hostile, (raw) => {
      const { found } = checkMessage(raw, freshBudget(0), 0)
      if (found.is !== 'act') {
        expect(found).toEqual({ is: 'dropped' })
        return
      }
      const keys = { ready: ['type'], save: ['state', 'type'], ask: ['id', 'prompt', 'type'] }
      expect(Object.keys(found.act).sort()).toEqual(keys[found.act.type])
      // Plain JSON, with nothing of the app's left in it.
      expect(JSON.parse(JSON.stringify(found.act))).toEqual(found.act)
    }),
    { numRuns: 500 },
  )
})

test('what the contract takes is taken, up to its limits', () => {
  const most = 'x'.repeat(64 * 1024 - 2)
  for (const state of [most, deep(APP_JSON_DEPTH_MAX), { a: undefined, at: new Date(0) }])
    expect(checkMessage({ type: 'save', state }, freshBudget(0), 0).found).toMatchObject({ is: 'act' }) // prettier-ignore
  expect(checkMessage({ type: 'save', state: `${most}x` }, freshBudget(0), 0).found).toEqual({ is: 'dropped' }) // prettier-ignore
  fc.assert(
    fc.property(good, (message) => {
      const { found } = checkMessage(structuredClone(message), freshBudget(0), 0)
      expect(found).toEqual({ is: 'act', act: JSON.parse(JSON.stringify(message)) })
    }),
    { numRuns: 300 },
  )
})

test('a hostile message costs no time', () => {
  const from = performance.now()
  for (const raw of HOSTILE) checkMessage(raw, freshBudget(0), 0)
  expect(performance.now() - from).toBeLessThan(1_000)
})

test('U3-4a: in any stream of messages the limits hold, and the budget stays small', () => {
  const message = fc.oneof({ weight: 4, arbitrary: good }, { weight: 1, arbitrary: hostile })
  const step = fc.record({ message, after: fc.constantFrom(0, 1, 100, 600, 3_000) })
  fc.assert(
    fc.property(fc.array(step, { maxLength: 120 }), (steps) => {
      let budget: Budget = freshBudget(0)
      let now = 0
      const counted: number[] = []
      for (const { message: raw, after } of steps) {
        now += after
        const { budget: next, found } = checkMessage(raw, budget, now)
        budget = next
        expect(budget.times.length).toBeLessThanOrEqual(APP_MESSAGES_MAX)
        if (found.is === 'act' && found.act.type !== 'save') counted.push(now)
        expect(counted.filter((at) => now - at < APP_MESSAGES_WITHIN_MS).length).toBeLessThanOrEqual(APP_MESSAGES_MAX) // prettier-ignore
      }
    }),
    { numRuns: 200 },
  )
})

test('over the limit a question is refused, a state is kept, and later all is well again', () => {
  let budget = freshBudget(0)
  const say = (raw: unknown, now: number) => {
    const checked = checkMessage(raw, budget, now)
    budget = checked.budget
    return checked.found
  }
  const ask = { type: 'ask', id: 'q', prompt: 'x' }
  for (let at = 0; at < APP_MESSAGES_MAX; at++) expect(say(ask, at).is).toBe('act')
  expect(say(ask, 100)).toEqual({ is: 'refused', id: 'q' })
  expect(say({ type: 'ready' }, 100)).toEqual({ is: 'dropped' })
  expect(say({ type: 'save', state: 1 }, 100).is).toBe('act')
  // The first of the twenty is ten seconds old.
  expect(say(ask, APP_MESSAGES_WITHIN_MS).is).toBe('act')
  expect(say(ask, APP_MESSAGES_WITHIN_MS)).toEqual({ is: 'refused', id: 'q' })
})

test('the app is stopped at 200 messages Score doesn’t know, however slowly, and at a flood of any kind', () => {
  let budget = freshBudget(0)
  const all: string[] = []
  for (let at = 0; at < BAD_MAX; at++) {
    const checked = checkMessage({ type: 'x' }, budget, at * APP_MESSAGES_WITHIN_MS)
    budget = checked.budget
    all.push(checked.found.is)
  }
  expect(all.indexOf('stopped')).toBe(BAD_MAX - 1)
  for (const [raw, apart, count] of [
    [{ type: 'save', state: 1 }, 1, FLOOD_MAX],
    // A game that saves with each picture it draws is careless, not hostile.
    [{ type: 'save', state: 1 }, 16, null],
  ] as const) {
    budget = freshBudget(0)
    let stopped: number | null = null
    for (let at = 0; at < 5_000 && stopped === null; at++) {
      const checked = checkMessage(raw, budget, at * apart)
      budget = checked.budget
      if (checked.found.is === 'stopped') {
        expect(checked.found.for).toBe('flood')
        stopped = at
      }
    }
    expect(stopped).toBe(count)
  }
})

test('only the number of the ping that is out answers it, once, and it needs no room', () => {
  const full: Budget = {
    ...freshBudget(0),
    times: Array<number>(APP_MESSAGES_MAX).fill(0),
    ping: 9,
  }
  const right = checkMessage({ type: 'pong', n: 9 }, full, 0)
  expect(right.found).toEqual({ is: 'alive' })
  expect(checkMessage({ type: 'pong', n: 9 }, right.budget, 0)).toMatchObject({ found: { is: 'dropped' }, budget: { bad: 1 } }) // prettier-ignore
  expect(checkMessage({ type: 'pong', n: 8 }, full, 0).found).toEqual({ is: 'dropped' })
})
