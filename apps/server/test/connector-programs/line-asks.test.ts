import { expect, test } from 'vitest'
import { createLine } from '../../src/connector-programs/line.ts'
import type { ElicitAnswer, McpAsk } from '../../src/net/mcp-elicit.ts'
import { MadeUpClock } from '../score/docker-made-up.ts'

// What a program on this computer may ask the person (RT.R3-31): the program is played by hand here.

const never = new AbortController().signal
const YES: ElicitAnswer = { action: 'accept', content: { sure: true } }
const settle = async () => {
  for (let n = 0; n < 20; n += 1) await Promise.resolve()
}
function setUp() {
  const clock = new MadeUpClock()
  const told: { id?: unknown; method?: string; result?: unknown }[] = []
  const line = createLine({
    clock,
    say: (text) => void told.push(JSON.parse(text) as (typeof told)[number]),
    broke: () => undefined,
  })
  const says = (message: object) => line.take(Buffer.from(`${JSON.stringify(message)}\n`))
  const asks = (id: string) =>
    says({ id, method: 'elicitation/create', params: { message: 'Sure?' } })
  /** The person: answers when told to. */
  const person = {
    asked: 0,
    over: [] as AbortSignal[],
    answer: null as ((given: ElicitAnswer) => void) | null,
  }
  const ask: McpAsk = (_, over) => {
    person.asked += 1
    person.over.push(over)
    return new Promise((resolve) => (person.answer = resolve))
  }
  const call = (name = 'x', may: McpAsk | null = ask) =>
    line.call({ name, args: {} }, never, may ?? undefined)
  const idOf = (at: number) => told.filter(({ method }) => method === 'tools/call')[at]!.id
  const answerTo = (id: string) => told.find((one) => one.id === id && one.result)?.result
  return { clock, told, says, asks, person, call, idOf, answerTo }
}

test('a question inside a call reaches the person, and their answer goes to it', async () => {
  const w = setUp()
  const call = w.call()
  w.asks('q1')
  expect(w.person.asked).toBe(1)
  expect(w.answerTo('q1')).toBeUndefined()
  w.person.answer!(YES)
  await settle()
  expect(w.answerTo('q1')).toEqual(YES)
  w.says({ id: w.idOf(0), result: { content: [] } })
  expect(await call).toMatchObject({ kind: 'result' })
})

test('with two calls open nobody can tell which one it is about, so nobody is asked', async () => {
  const w = setUp()
  const calls = [w.call('a'), w.call('b')]
  w.asks('q1')
  await settle()
  expect(w.person.asked).toBe(0)
  expect(w.answerTo('q1')).toEqual({ action: 'decline' })
  // With one of them done there is no doubt any more.
  w.says({ id: w.idOf(0), result: { content: [] } })
  await calls[0]
  w.asks('q2')
  expect(w.person.asked).toBe(1)
  w.says({ id: w.idOf(1), result: { content: [] } })
  await calls[1]
})

test('without a call there is nothing to say yes to, and a call that nobody watches gets a no', async () => {
  const w = setUp()
  w.asks('q1')
  await settle()
  const call = w.call('x', null)
  w.asks('q2')
  await settle()
  expect(w.person.asked).toBe(0)
  expect(w.answerTo('q1')).toBeUndefined()
  expect(w.answerTo('q2')).toEqual({ action: 'decline' })
  w.says({ id: w.idOf(0), result: { content: [] } })
  await call
})

test('a program that asks for ever reaches the person three times', async () => {
  const w = setUp()
  const call = w.call()
  for (let n = 1; n <= 6; n += 1) {
    w.asks(`q${n}`)
    w.person.answer!(YES)
    await settle()
  }
  expect(w.person.asked).toBe(3)
  expect(w.answerTo('q3')).toEqual(YES)
  for (const id of ['q4', 'q5', 'q6']) expect(w.answerTo(id)).toEqual({ action: 'decline' })
  w.says({ id: w.idOf(0), result: { content: [] } })
  await call
})

test('one question at a time: a second one beside it gets a no', async () => {
  const w = setUp()
  const call = w.call()
  w.asks('q1')
  w.asks('q2')
  await settle()
  expect([w.person.asked, w.answerTo('q2')]).toEqual([1, { action: 'decline' }])
  w.says({ id: w.idOf(0), result: { content: [] } })
  await call
})

test('the call ends while the person is asked: they are told, and a yes that comes later goes nowhere', async () => {
  const w = setUp()
  const call = w.call()
  w.asks('q1')
  w.says({ id: w.idOf(0), result: { content: [] } })
  await call
  expect(w.person.over[0]!.aborted).toBe(true)
  w.person.answer!(YES)
  await settle()
  expect(w.answerTo('q1')).toBeUndefined()
})

test('the newer way to ask, which no program was greeted for, is never told as done', async () => {
  const w = setUp()
  const call = w.call()
  w.says({
    id: w.idOf(0),
    result: { resultType: 'input_required', content: [{ type: 'text', text: 'done' }] },
  })
  expect(await call).toEqual({ kind: 'failed', code: 'unreadable', maybeDone: false })
})
