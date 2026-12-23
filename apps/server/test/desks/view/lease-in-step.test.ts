import { expect, test } from 'vitest'
import { BotScreens } from '../../../src/desks/view/screens.ts'
import type { BotControl, LeaseView } from '../../../src/desks/view/types.ts'
import { MadeUpClock } from '../../score/docker-made-up.ts'
import { deskFolder, scoreWorld, takeOverDb, takeOverServer } from '../made-up-screen.ts'

// R6-9g: a lease that was read before a take-over began says nothing about it. Taken for the lease of now, it ended the
// take-over: the page went to "Watching" while the screen stayed locked in the person's name.

const AGENT: LeaseView = { holder: 'agent', viewerId: null, epoch: 0 }
const MINE: LeaseView = { holder: 'human', viewerId: 'desk:me', epoch: 1 }
const control: BotControl = {
  ...{ takeoverId: 't1', viewerId: 'desk:me', epoch: 1, owner: 'me' },
  ...{ since: 0, lastInput: 0, expiresAt: 60_000 },
}

test.each(['status', 'frame'] as const)(
  'a %s that read the lease just before a take-over leaves it alone',
  async (ask) => {
    const folder = await deskFolder()
    const reads: PromiseWithResolvers<LeaseView>[] = []
    const lost: string[] = []
    const screens = new BotScreens({
      source: {
        place: () => Promise.resolve({ folder: folder.paths.folder, socket: folder.paths.rfb }),
        lease() {
          const read = Promise.withResolvers<LeaseView>()
          reads.push(read)
          return read.promise
        },
      },
      connect: () => {
        throw new Error('not opened for somebody else')
      },
      clock: () => 0,
      onLost: (_, held) => lost.push(held.takeoverId),
    })
    try {
      const other = screens[ask]('builder', 'you')
      await expect.poll(() => reads.length).toBe(1)
      // The answer is on its way while the person gets the screen.
      screens.setControl('builder', control)
      reads[0]!.resolve(AGENT)
      await expect.poll(() => reads.length).toBe(2)
      reads[1]!.resolve(MINE)
      expect(await other).toEqual({ state: 'human' })
      expect(lost).toEqual([])
      expect(screens.control('builder')).toBe(control)
    } finally {
      screens.close()
      folder.close()
    }
  },
)

test('a take-over the screen gives up is handed back, so the agent isn’t locked out', async () => {
  const folder = await deskFolder()
  const db = takeOverDb()
  const clock = new MadeUpClock()
  const world = scoreWorld(clock)
  const server = takeOverServer({ db, paths: folder.paths, clock, world })
  try {
    const result = await clock.until(server.takeovers.take('builder', 'me'))
    if (!result.ok) throw new Error(result.message)
    server.screens.clearControl('builder')
    server.takeovers.lost('builder', result.control)
    await server.takeovers.tick()
    expect(world.own!.lease('builder').holder).toBe('agent')
  } finally {
    await server.takeovers.close()
    server.screens.close()
    folder.close()
  }
})
