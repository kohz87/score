import fc from 'fast-check'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { createServer, type Server, type Socket } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { inflateSync } from 'node:zlib'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { half } from '../../../src/desks/view/half.ts'
import { BotScreens } from '../../../src/desks/view/screens.ts'
import { hello, rawRect, update } from './rfb-stream.ts'

// The two sizes a phone asks for (RT.app screens). A page reads `full`, as before.

const Picture = fc
  .tuple(fc.integer({ min: 1, max: 9 }), fc.integer({ min: 1, max: 9 }))
  .chain(([width, height]) =>
    fc
      .uint8Array({ minLength: width * height * 4, maxLength: width * height * 4 })
      .map((rgbx) => ({ width, height, rgbx })),
  )

test('half of any picture has the mean of its dots and never reads outside', () => {
  fc.assert(
    fc.property(Picture, ({ width, height, rgbx }) => {
      // Whoever reads outside gets a number that no dot has, and it would show.
      const watched = new Proxy(rgbx, {
        get(of, at) {
          if (typeof at === 'string' && /^-?\d+$/.test(at))
            expect(Number(at)).toBeLessThan(of.length)
          return Reflect.get(of, at) as unknown
        },
      })
      const small = half({ width, height, rgbx: watched })
      expect([small.width, small.height]).toEqual([Math.ceil(width / 2), Math.ceil(height / 2)])
      expect(small.rgbx).toHaveLength(small.width * small.height * 4)
      for (let y = 0; y < small.height; y++)
        for (let x = 0; x < small.width; x++)
          for (let c = 0; c < 3; c++) {
            const of: number[] = []
            for (const down of [y * 2, y * 2 + 1])
              for (const right of [x * 2, x * 2 + 1])
                if (down < height && right < width) of.push(rgbx[(down * width + right) * 4 + c]!)
            const mean = of.reduce((sum, one) => sum + one, 0) / of.length
            // Half a step up, as people round.
            expect(small.rgbx[(y * small.width + x) * 4 + c]).toBe(Math.floor(mean + 0.5))
          }
    }),
  )
})

let dir: string
let servers: Server[]
let clients: Socket[]
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'score-half-'))
  servers = []
  clients = []
})
afterEach(() => {
  for (const client of clients) client.destroy()
  for (const server of servers) server.close()
  rmSync(dir, { recursive: true, force: true })
})
const SIDE = 8
const whole = (shade: number) => Buffer.alloc(SIDE * SIDE * 4, shade)
/** A screen whose pictures come when the test says so. */
async function screen() {
  const folder = join(dir, 'desk')
  mkdirSync(folder)
  const socket = join(folder, 'screen.sock')
  const server = createServer((client) => {
    clients.push(client)
    client.on('error', () => undefined)
    client.resume()
    client.write(Buffer.concat([hello(SIDE, SIDE), update(rawRect(0, 0, SIDE, SIDE, whole(1)))]))
  })
  servers.push(server)
  await new Promise<void>((up) => server.listen(socket, up))
  const at = { now: 1_000_000 }
  const bot = new BotScreens({
    source: {
      place: async () => ({ folder, socket }),
      lease: async () => ({ holder: 'agent', viewerId: null, epoch: 0 }),
    },
    clock: () => at.now,
  })
  const look = async (size: 'small' | 'full') => {
    const frame = await bot.frame('builder', undefined, size)
    if (!('png' in frame)) throw new Error(frame.state)
    const length = frame.png.readUInt32BE(33)
    const [side, dots] = [
      frame.png.readUInt32BE(16),
      inflateSync(frame.png.subarray(41, 41 + length)),
    ]
    const shades = new Set<number>()
    for (let y = 0; y < side; y++)
      for (let x = 0; x < side * 3; x++) shades.add(dots[y * (side * 3 + 1) + 1 + x]!)
    return { seq: frame.seq, side, shades: [...shades], png: frame.png }
  }
  return { bot, at, look }
}

test('small and full of one seq show the same moment', async () => {
  const { bot, look } = await screen()
  try {
    await fc.assert(
      fc.asyncProperty(
        fc.array(fc.tuple(fc.integer({ min: 2, max: 255 }), fc.integer({ min: 0, max: SIDE - 1 }), fc.boolean()), { minLength: 1, maxLength: 4 }), // prettier-ignore
        async (updates) => {
          for (const [shade, rows, smallFirst] of updates) {
            const [first, second] = smallFirst ? (['small', 'full'] as const) : (['full', 'small'] as const) // prettier-ignore
            const one = await look(first)
            // Half of the next picture has come when the other size is asked for.
            const next = update(rawRect(0, 0, SIDE, SIDE, whole(shade)))
            const part = 4 + 12 + rows * SIDE * 4
            clients[0]!.write(next.subarray(0, part))
            await new Promise((done) => setTimeout(done, 2))
            const two = await look(second)
            expect([two.seq, two.shades]).toEqual([one.seq, one.shades])
            expect(one.shades).toHaveLength(1)
            expect(Math.max(one.side, two.side)).toBe(2 * Math.min(one.side, two.side))
            // Made once, however many ask.
            expect((await look(first)).png).toBe(one.png)
            clients[0]!.write(next.subarray(part))
            await expect
              .poll(async () => (await look('small')).seq, { interval: 2 })
              .toBe(one.seq + 1)
            expect((await look('full')).shades).toEqual([shade])
          }
        },
      ),
      { numRuns: 25 },
    )
  } finally {
    bot.close()
  }
})

test('a screen that is opened anew never says a number it had before', async () => {
  const { bot, at, look } = await screen()
  try {
    const before = await look('small')
    // Nobody looked for a while, and its connection was closed.
    clients[0]!.destroy()
    at.now += 20_000
    await expect.poll(async () => (await bot.status('builder')).state).toBe('running')
    const after = await look('small')
    expect(clients).toHaveLength(2)
    expect(after.seq).toBeGreaterThan(before.seq)
  } finally {
    bot.close()
  }
})
