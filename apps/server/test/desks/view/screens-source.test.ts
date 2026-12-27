import fc from 'fast-check'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { createServer, type Server, type Socket } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { inflateSync } from 'node:zlib'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { BotScreens } from '../../../src/desks/view/screens.ts'
import type { BotControl, LeaseView, ScreenSource } from '../../../src/desks/view/types.ts'
import { type Rgb, screenOf } from './rfb-stream.ts'

// The viewer over a made-up source (RT.R6-2): no engine is behind it, only two folders with a screen each.

const RED: Rgb = [200, 0, 0]
const BLUE: Rgb = [0, 0, 200]
/** Time stands still: a connection closes because of what the source says, never because nobody looked for 15 s. */
const NOW = 1_000_000
const AGENT: LeaseView = { holder: 'agent', viewerId: null, epoch: 0 }

let dir: string
let servers: Server[]
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'score-screen-source-'))
  servers = []
})
afterEach(() => {
  for (const server of servers) server.close()
  rmSync(dir, { recursive: true, force: true })
})

/** A screen of one colour in a folder of its own. */
async function screenIn(name: string, rgb: Rgb) {
  const folder = join(dir, name)
  mkdirSync(folder)
  const clients: Socket[] = []
  const server = createServer((socket) => {
    clients.push(socket)
    socket.on('error', () => undefined)
    socket.resume()
    socket.write(screenOf(4, 2, rgb))
  })
  servers.push(server)
  const socket = join(folder, 'screen.sock')
  await new Promise<void>((resolve) => server.listen(socket, resolve))
  return { place: { folder, socket }, clients }
}
const viewer = (source: Partial<ScreenSource>, onLost?: () => void) =>
  new BotScreens({
    source: {
      place: async () => ({ state: 'off' }),
      lease: async () => AGENT,
      ...source,
    },
    clock: () => NOW,
    ...(onLost ? { onLost } : {}),
  })
/** The colour of the first pixel, or the state that came instead of a picture. */
function colour(frame: Awaited<ReturnType<BotScreens['frame']>>) {
  if (!('png' in frame)) return frame.state
  const length = frame.png.readUInt32BE(33)
  return [...inflateSync(frame.png.subarray(41, 41 + length)).subarray(1, 4)]
}

test('a screen that moved: the old connection is closed and its picture is never given for the new one', async () => {
  const red = await screenIn('one', RED)
  const blue = await screenIn('two', BLUE)
  let place = red.place
  const bot = viewer({ place: async () => place })
  try {
    expect(colour(await bot.frame('builder'))).toEqual(RED)
    place = blue.place
    expect(colour(await bot.frame('builder'))).toEqual(BLUE)
    await expect.poll(() => red.clients.map((client) => client.destroyed)).toEqual([true])
    expect(blue.clients).toHaveLength(1)
  } finally {
    bot.close()
  }
})

test('a picture made while another caller finds the screen elsewhere is dropped', async () => {
  const red = await screenIn('one', RED)
  const blue = await screenIn('two', BLUE)
  let place = red.place
  let reads = 0
  const bot: BotScreens = viewer({
    place: async () => place,
    // The second read is the one after the grab: the screen moves and someone else looks just then.
    lease: async () => {
      if (++reads === 2) {
        place = blue.place
        await bot.status('builder')
      }
      return AGENT
    },
  })
  try {
    expect(await bot.frame('builder')).toEqual({ state: 'off' })
    expect(colour(await bot.frame('builder'))).toEqual(BLUE)
  } finally {
    bot.close()
  }
})

test('taken over and given back between two looks: nothing of the time in between is ever shown', async () => {
  const red = await screenIn('one', RED)
  let lease = AGENT
  const bot = viewer({ place: async () => red.place, lease: async () => lease })
  try {
    await fc.assert(
      fc.asyncProperty(
        fc.array(fc.tuple(fc.constantFrom('hands', 'none'), fc.constantFrom('small', 'full', 'status')), { minLength: 1, maxLength: 5 }), // prettier-ignore
        async (looks) => {
          for (const [between, how] of looks) {
            const before = red.clients.length
            const epoch = lease.epoch
            // Nobody asked while the person had it: only the number says so.
            if (between === 'hands') lease = { ...AGENT, epoch: epoch + 2 }
            const seen = how === 'status' ? await bot.status('builder') : await bot.frame('builder', undefined, how) // prettier-ignore
            if (!('png' in seen)) expect(seen.state).toBe('running')
            const opened = red.clients.length - before
            expect(opened).toBe(between === 'hands' || before === 0 ? 1 : 0)
          }
        },
      ),
      { numRuns: 20 },
    )
  } finally {
    bot.close()
  }
})

test.each(['status', 'frame'] as const)(
  'taken over while the first picture loads: a %s says so, and one that was given back again is asked for anew',
  async (ask) => {
    const folder = join(dir, 'slow')
    mkdirSync(folder)
    const clients: Socket[] = []
    const server = createServer((socket) => {
      clients.push(socket)
      socket.on('error', () => undefined)
      socket.resume()
    })
    servers.push(server)
    const place = { folder, socket: join(folder, 'screen.sock') }
    await new Promise<void>((resolve) => server.listen(place.socket, resolve))
    let lease = AGENT
    const bot = viewer({ place: async () => place, lease: async () => lease })
    try {
      const first = bot[ask]('builder')
      await expect.poll(() => clients.length).toBe(1)
      lease = { holder: 'human', viewerId: 'desk:me', epoch: 1 }
      clients[0]!.write(screenOf(4, 2, RED))
      expect(await first).toEqual({ state: 'human' })
      expect(await bot.held('builder')).toBe(true)

      lease = { ...AGENT, epoch: 2 }
      const second = bot[ask]('builder')
      await expect.poll(() => clients.length).toBe(2)
      lease = { ...AGENT, epoch: 4 }
      clients[1]!.write(screenOf(4, 2, RED))
      await expect.poll(() => clients.length).toBe(3)
      clients[2]!.write(screenOf(4, 2, BLUE))
      const seen = await second
      if ('png' in seen) expect(colour(seen)).toEqual(BLUE)
      else expect(seen.state).toBe('running')
      expect(await bot.held('builder')).toBe(false)
    } finally {
      bot.close()
    }
  },
)

test('a screen that is gone closes the connection and passes on the reason', async () => {
  const red = await screenIn('one', RED)
  let gone = false
  const bot = viewer({
    place: async () => (gone ? { state: 'unavailable', reason: 'It was removed.' } : red.place),
  })
  try {
    expect((await bot.status('builder')).state).toBe('running')
    gone = true
    expect(await bot.frame('builder')).toEqual({ state: 'unavailable', reason: 'It was removed.' })
    await expect.poll(() => red.clients[0]!.destroyed, { timeout: 8000 }).toBe(true)
  } finally {
    bot.close()
  }
})

test('a socket outside the folder that was checked is refused', async () => {
  const red = await screenIn('one', RED)
  mkdirSync(join(dir, 'empty'))
  for (const folder of [join(dir, 'empty'), dir]) {
    const bot = viewer({ place: async () => ({ folder, socket: red.place.socket }) })
    expect((await bot.status('builder')).state).toBe('unavailable')
    bot.close()
  }
  expect(red.clients).toHaveLength(0)
})

test('a lease that can’t be read counts as held by a person, at any read and for any failure', async () => {
  const red = await screenIn('one', RED)
  await fc.assert(
    fc.asyncProperty(
      // Which read fails first: the one before the picture, or the one after it.
      fc.integer({ min: 1, max: 2 }),
      fc.boolean(),
      fc.anything(),
      fc.boolean(),
      async (failing, atOnce, error, taken) => {
        const viewerId = 'score:abcdefghijklmnop'
        const held: LeaseView = { holder: 'human', viewerId, epoch: 3 }
        let reads = 0
        let lost = 0
        const bot = viewer(
          {
            place: async () => red.place,
            lease: () => {
              if (++reads < failing) return Promise.resolve(taken ? held : AGENT)
              if (atOnce) throw error
              return Promise.reject(error)
            },
          },
          () => void lost++,
        )
        const control: BotControl = {
          takeoverId: 't1',
          viewerId,
          epoch: 3,
          owner: 'me',
          since: NOW,
          lastInput: NOW,
          expiresAt: NOW + 60_000,
        }
        if (taken) bot.setControl('builder', control)
        try {
          expect(await bot.frame('builder', 'me')).toEqual({ state: 'human' })
          expect(reads).toBe(failing)
          // Not Score's either: a takeover ends, and nothing it typed goes out any more.
          expect(bot.control('builder')).toBeUndefined()
          expect(lost).toBe(taken ? 1 : 0)
          expect(
            await bot.input('builder', 'me', 't1', [{ k: 'key', keysym: 0x61, down: true }]),
          ).toBe('lost')
        } finally {
          bot.close()
        }
      },
    ),
    { numRuns: 40 },
  )
})
