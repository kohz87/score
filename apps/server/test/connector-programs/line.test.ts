import fc from 'fast-check'
import { expect, test } from 'vitest'
import { createLine } from '../../src/connector-programs/line.ts'
import { createPace, PACE } from '../../src/connector-programs/pace.ts'
import { MadeUpClock } from '../score/docker-made-up.ts'

// What a program says to Score, and how much (RT.R3-11): the program is a function here.

const never = new AbortController().signal
type Told = { id?: number; method: string }
function setUp(hears: (message: Told, reply: (result: unknown) => void) => void = () => undefined) {
  const clock = new MadeUpClock()
  const broke: string[] = []
  const told: Told[] = []
  const line = createLine({
    clock,
    say(text) {
      const message = JSON.parse(text) as Told
      told.push(message)
      hears(message, (result) => line.take(Buffer.from(`${JSON.stringify({ id: message.id, result })}\n`))) // prettier-ignore
    },
    broke: ({ message }) => void broke.push(message),
  })
  const call = (name = 'x') => line.call({ name, args: {} }, never)
  return { clock, broke, told, line, call }
}
const note = `${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/progress', params: {} })}\n`

test('messages without end are stopped soon, whatever they are', async () => {
  for (const one of [note, 'a line of a log\n', '\n', `[${'1,'.repeat(5000)}1]\n`]) {
    const w = setUp()
    let taken = 0
    const piece = Buffer.from(one.repeat(Math.ceil(65_536 / one.length)))
    while (w.broke.length === 0 && taken < 300_000_000) {
      w.line.take(piece)
      taken += piece.length
    }
    expect(w.broke).toEqual([expect.stringContaining('more than Score can read')])
    expect(taken).toBeLessThanOrEqual(PACE.bytes + piece.length)
    expect(await w.call()).toMatchObject({ kind: 'failed' })
  }
})

test('one that talks for days, writes its log there and asks for a sign of life is let be', async () => {
  const w = setUp((message, reply) => message.method === 'tools/call' && reply({ content: [] }))
  const ping = `${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' })}\n`
  for (let hour = 0; hour < 48; hour += 1)
    for (let n = 0; n < 60; n += 1) {
      w.clock.time += 60_000
      w.line.take(Buffer.from(note.repeat(1000) + 'log\n'.repeat(50) + ping.repeat(5)))
    }
  expect(w.broke).toEqual([])
  expect(await w.call()).toMatchObject({ kind: 'result' })
})

test('any pace: too much in one while is seen, and what fits every while never is', () => {
  const some = fc.array(fc.tuple(fc.nat(4000), fc.nat(5_000_000)), { maxLength: 60 })
  fc.assert(
    fc.property(some, (all) => {
      const clock = new MadeUpClock()
      const pace = createPace(clock)
      let inWhile: number[][] = []
      for (const [wait, bytes] of all) {
        clock.time += wait
        inWhile = [...inWhile, [clock.time, bytes]].filter(([at]) => clock.time - at! < PACE.ms)
        const recent = inWhile.reduce((sum, [, count]) => sum + count!, 0)
        // Counted from fixed times, so at most as much as came lately.
        if (!pace('bytes', bytes)) expect(recent).toBeGreaterThan(PACE.bytes)
      }
      expect(pace('bytes', PACE.bytes + 1)).toBe(false)
    }),
  )
})

test('a slow tool ends its own call alone, while the program answers', async () => {
  const w = setUp(({ method, id }, reply) => {
    if (method === 'ping') reply({})
    if (method === 'tools/call' && id === 2) void w.clock.after(55_000).then(() => reply({ content: [] })) // prettier-ignore
  })
  const slow = w.call('slow')
  await w.clock.pass(10_000)
  const other = w.call('other')
  expect(await w.clock.until(slow)).toEqual({ kind: 'failed', code: 'timeout', maybeDone: true })
  expect(await w.clock.until(other)).toMatchObject({ kind: 'result' })
  expect(w.broke).toEqual([])
  expect(w.told).toContainEqual({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: 1 } }) // prettier-ignore
})

test('one that answers nothing any more is ended, and everybody hears it', async () => {
  const w = setUp()
  const slow = w.call()
  await w.clock.pass(55_000)
  const other = w.call()
  await w.clock.until(slow)
  expect(await w.clock.until(other)).toMatchObject({ kind: 'failed', code: 'timeout' })
  await w.clock.pass(20_000)
  expect(w.broke).toEqual(['The server took too long to answer.'])
})
