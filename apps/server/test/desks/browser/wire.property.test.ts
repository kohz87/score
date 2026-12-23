import { duplexPair } from 'node:stream'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import { createWire, MessageCutter, WIRE_LIMITS } from '../../../src/desks/browser/wire.ts'

// The browser's end of the line says anything, cut anywhere. Every request still ends once, and nothing is thrown outside.

const LIMITS = { messageBytes: 2000, unsentBytes: 1e6, requests: 20, requestMs: 30 }
const zero = Buffer.from([0])

type Noise = {
  kind: 'answer' | 'refuse' | 'wrong-id' | 'broken' | 'large' | 'event' | 'other-session' | 'odd'
  of: number
  text: string
}
const noise: fc.Arbitrary<Noise> = fc.record({
  kind: fc.constantFrom(
    'answer',
    'answer',
    'refuse',
    'wrong-id',
    'broken',
    'large',
    'event',
    'other-session',
    'odd',
  ),
  of: fc.nat(9),
  text: fc.string({ unit: 'grapheme', maxLength: 30 }),
})

function bytesOf({ kind, of, text }: Noise): Buffer {
  const id = of + 1
  const said = {
    answer: { id, result: { data: text }, sessionId: 'S', more: text },
    refuse: { id, error: { message: text }, sessionId: 'S' },
    'wrong-id': { id: id + 1000, result: { data: text }, sessionId: 'S' },
    broken: null,
    large: { id, result: { data: 'x'.repeat(5000) }, sessionId: 'S' },
    event: { method: 'Page.windowOpen', params: { url: text }, sessionId: 'S' },
    'other-session': { id, result: { data: text }, sessionId: 'another' },
    odd: { id, result: { data: { deep: [text] } }, sessionId: 'S' },
  }[kind]
  const line = said ? JSON.stringify(said) : `{"id":${id},"result":${text.replaceAll('\0', '')}`
  return Buffer.concat([Buffer.from(line), zero])
}

test('random messages and cuts: each request ends once, with its own answer', async () => {
  await fc.assert(
    fc.asyncProperty(
      fc.array(noise, { maxLength: 25 }),
      fc.array(fc.integer({ min: 1, max: 400 }), { minLength: 1, maxLength: 20 }),
      fc.boolean(),
      async (said, cuts, breaks) => {
        const [near, far] = duplexPair()
        far.resume()
        const wire = createWire(near, LIMITS)
        const events: string[] = []
        wire.on('Page.windowOpen', ({ url }) => events.push(url))
        let ends = 0
        const requests = Array.from({ length: 10 }, () =>
          wire
            .send('Page.captureScreenshot', { format: 'png' }, 'S')
            .then(
              ({ data }) => data,
              (error: { problem: string }) => ({ problem: error.problem }),
            )
            .finally(() => ends++),
        )
        const stream = Buffer.concat(said.map(bytesOf))
        for (let at = 0, i = 0; at < stream.length; i++) {
          const size = cuts[i % cuts.length]!
          far.write(stream.subarray(at, at + size))
          at += size
        }
        if (breaks) setImmediate(() => far.destroy())
        const results = await Promise.all(requests)
        expect(ends).toBe(10)
        results.forEach((result, i) => {
          const first = said.find(
            ({ kind, of }) => of === i && ['answer', 'refuse', 'large', 'odd'].includes(kind),
          )
          const wanted = !first
            ? { problem: expect.stringMatching(/^(timeout|closed)$/) as string }
            : first.kind === 'answer'
              ? first.text.toWellFormed()
              : {
                  problem: { refuse: 'refused', large: 'too-large', odd: 'unreadable' }[
                    first.kind as 'refuse'
                  ],
                }
          if (breaks && JSON.stringify(result) === '{"problem":"closed"}') return
          expect(result).toEqual(wanted)
        })
        if (!breaks)
          expect(events).toEqual(
            said.filter(({ kind }) => kind === 'event').map(({ text }) => text.toWellFormed()),
          )
        wire.close()
        await wire.closed
        await expect(wire.send('Page.enable', {})).rejects.toMatchObject({ problem: 'closed' })
      },
    ),
    { numRuns: 60 },
  )
})

test('an answer of 40 MB ends its request, is not kept, and the line goes on', async () => {
  const [near, far] = duplexPair()
  far.resume()
  const wire = createWire(near)
  const large = wire
    .send('Page.captureScreenshot', { format: 'png' })
    .catch((error: unknown) => error)
  const next = wire.send('Page.captureScreenshot', { format: 'png' })
  far.write('{"id":1,"result":{"data":"')
  const piece = Buffer.alloc(1024 * 1024, 'x')
  for (let i = 0; i < 40; i++) far.write(piece)
  far.write('"}}\0{"id":2,"result":{"data":"ok"}}\0')
  expect(await large).toMatchObject({ problem: 'too-large' })
  expect(await next).toEqual({ data: 'ok' })
  wire.close()
})

test('what is kept of a message that never ends stays under the limit, however small its pieces', () => {
  const cutter = new MessageCutter(
    WIRE_LIMITS.messageBytes,
    () => {},
    () => {},
  )
  const piece = Buffer.alloc(64 * 1024, 'x')
  let most = 0
  for (let i = 0; i < 1000; i++) {
    cutter.push(piece)
    most = Math.max(most, cutter.held)
  }
  expect(most).toBeLessThanOrEqual(WIRE_LIMITS.messageBytes)
  const small = new MessageCutter(
    1000,
    () => {},
    () => {},
  )
  for (let i = 0; i < 5000; i++) {
    small.push(piece.subarray(0, 1))
    expect(small.held).toBeLessThanOrEqual(1000)
  }
})

test('more than 200 open requests are refused, not collected', async () => {
  const [near, far] = duplexPair()
  far.resume()
  const wire = createWire(near)
  const results = Array.from({ length: 250 }, () =>
    wire.send('Page.enable', {}).catch((error: { problem: string }) => error.problem),
  )
  wire.close()
  const ended = await Promise.all(results)
  expect(ended.filter((one) => one === 'too-many')).toHaveLength(50)
  expect(ended.filter((one) => one === 'closed')).toHaveLength(200)
})
