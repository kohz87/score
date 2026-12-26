import fc from 'fast-check'
import { createHash } from 'node:crypto'
import { createServer as createHttp } from 'node:http'
import { connect as connectTcp, createServer, type AddressInfo } from 'node:net'
import { setTimeout as wait } from 'node:timers/promises'
import { afterEach, expect, test, vi } from 'vitest'
import { Narrow } from '../../src/phone/narrow.ts'
import { madeUpDoor, WIDE } from './listener-helpers.ts'
import { MadeUpPhone, over } from './made-up-phone.ts'

// TCP keeps the order of bytes and nothing else: a slow network joins the end of a phone's handshake with its first request, or cuts both
// anywhere. Here a real TLS client speaks through a line that does so on purpose.

const ends: (() => void)[] = []
afterEach(() => ends.splice(0).forEach((end) => end()))

const digest = (bytes: Buffer) => `${bytes.length} ${createHash('sha256').update(bytes).digest('hex')}` // prettier-ignore

/** Answers each request with what it has read of it. */
function echo() {
  return createHttp((request, response) => {
    const parts: Buffer[] = []
    request.on('data', (part: Buffer) => parts.push(part))
    request.on('end', () => response.end(digest(Buffer.concat(parts))))
  })
}
/** What the phone says is collected until it falls silent, then sent on in pieces of these sizes, the last one again and again. */
async function line(port: number, sizes: readonly number[], gapMs: number) {
  const server = createServer({ noDelay: true }, (near) => {
    const far = connectTcp({ host: '127.0.0.1', port, noDelay: true })
    let said: Buffer[] = []
    let silent: NodeJS.Timeout | undefined
    let last: Promise<unknown> = Promise.resolve()
    let n = 0
    async function pass(all: Buffer) {
      for (let at = 0; at < all.length;) {
        const size = sizes[Math.min(n++, sizes.length - 1)]!
        far.write(all.subarray(at, at + size))
        at += size
        // Otherwise the system would join them again. Many small ones only need a round of their own.
        if (at < all.length) await wait(n < 20 ? gapMs : 0)
      }
    }
    near.on('data', (part) => {
      said.push(part)
      clearTimeout(silent)
      silent = setTimeout(() => {
        const all = Buffer.concat(said)
        said = []
        last = last.then(() => pass(all))
      }, 15)
    })
    far.on('data', (part) => near.write(part))
    for (const [one, other] of [[near, far], [far, near]] as const) {
      one.on('error', () => undefined)
      one.on('close', () => other.destroy())
    } // prettier-ignore
    ends.push(() => near.destroy())
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  ends.push(() => server.close())
  return (server.address() as AddressInfo).port
}
async function world() {
  const phone = new MadeUpPhone()
  const door = await madeUpDoor([phone], { limits: WIDE, http: echo(), handshakeMs: 8000, mostEach: 50 }) // prettier-ignore
  return async (body: Buffer, sizes: readonly number[], gapMs = 2) => {
    const socket = await phone.connect(await line(door.port, sizes, gapMs), door.key)
    const first = await over(socket, 'POST', '/first', body)
    const second = await over(socket, 'POST', '/second', Buffer.from('and on'))
    socket.destroy()
    return [first, second].map(({ status, bytes }) => `${status} ${bytes.toString()}`)
  }
}
const right = (body: Buffer) => [`200 ${digest(body)}`, `200 ${digest(Buffer.from('and on'))}`]
const bodyOf = (size: number) => Buffer.from(Array.from({ length: size }, (_, n) => (n * 31 + (n >> 8)) & 255)) // prettier-ignore

test('a first request that comes in one piece with the end of the handshake is answered, whatever its size', async () => {
  const ask = await world()
  for (const size of [0, 1, 1000, 1500, 2048, 4096, 16_384, 63_000, 65_536, 100_000])
    expect(await ask(bodyOf(size), [1e6]), String(size)).toEqual(right(bodyOf(size)))
}, 60_000)

test('however the bytes of a phone are cut into pieces, the answers are the same', async () => {
  const ask = await world()
  const size = fc.oneof(
    fc.integer({ min: 1, max: 700 }),
    fc.integer({ min: 1900, max: 4200 }),
    fc.integer({ min: 1, max: 110_000 }),
  )
  await fc.assert(
    fc.asyncProperty(
      fc.integer({ min: 0, max: 100_000 }),
      // The last one is large, or a request of 100 KB would come byte by byte.
      fc.array(size, { maxLength: 12 }),
      fc.integer({ min: 1500, max: 110_000 }),
      fc.integer({ min: 0, max: 4 }),
      async (bytes, sizes, last, gapMs) => {
        const body = bodyOf(bytes)
        expect(await ask(body, [...sizes, last], gapMs)).toEqual(right(body))
      },
    ),
    { numRuns: 60 },
  )
}, 120_000)

test('what an unknown key sends with the end of its handshake is never passed on', async () => {
  const widen = vi.spyOn(Narrow.prototype, 'widen')
  ends.push(() => widen.mockRestore())
  const [linked, unknown] = [new MadeUpPhone(), new MadeUpPhone()]
  const door = await madeUpDoor([linked], { limits: WIDE })
  const ask = async (phone: MadeUpPhone) =>
    over(await phone.connect(await line(door.port, [1e6], 0), door.key), 'POST', '/', bodyOf(60_000)) // prettier-ignore
  await expect(ask(unknown)).rejects.toThrow()
  await expect.poll(door.strangers).toBe(1)
  expect([widen.mock.calls.length, door.read.length]).toEqual([0, 0])
  expect((await ask(linked)).status).toBe(200)
  expect(widen).toHaveBeenCalledTimes(1)
})
