import { afterEach, beforeEach, expect, test } from 'vitest'
import type { BotInputEvent } from '@score/contract'
import type { ScoreDb } from '../../src/db/index.ts'
import { MadeUpClock } from '../score/docker-made-up.ts'
import {
  deskFolder,
  hermesWorld,
  rowsOf,
  scoreWorld,
  takeOverDb,
  takeOverServer,
  type KeeperWorld,
} from './made-up-screen.ts'

// R6-7d: a take-over behaves alike whoever keeps the lease, Hermes or Score. What only Hermes can do (a gateway that is down or
// silent) is in test/hermes/bot-takeover.test.ts, unchanged.

let db: ScoreDb
let clock: MadeUpClock
let folder: Awaited<ReturnType<typeof deskFolder>>
beforeEach(async () => {
  db = takeOverDb()
  clock = new MadeUpClock()
  folder = await deskFolder()
})
afterEach(() => {
  folder.close()
})

const KEEPERS: [string, () => KeeperWorld][] = [
  ['Hermes', () => hermesWorld(folder.paths.folder)],
  ['Score', () => scoreWorld(clock)],
]
const start = (world: KeeperWorld) => takeOverServer({ db, paths: folder.paths, clock, world })
type Server = ReturnType<typeof start>
async function taken(server: Server, owner = 'me') {
  const result = await clock.until(server.takeovers.take('builder', owner))
  if (!result.ok) throw new Error(result.message)
  return result.control.takeoverId
}
const A: BotInputEvent = { k: 'key', keysym: 0x61, down: true }
const holder = async (world: KeeperWorld) => (await world.lease()).holder

test.each(KEEPERS)('%s: taken, driven by its taker alone, and given back once', async (_, make) => {
  const world = make()
  const server = start(world)
  const { takeovers, screens } = server
  expect(await screens.input('builder', 'me', 'none', [A])).toBe('lost')
  const id = await taken(server)
  expect(await holder(world)).toBe('human')
  expect(await screens.status('builder', 'me')).toMatchObject({ control: { takeoverId: id } })
  expect(await screens.status('builder', 'you')).toEqual({ state: 'human' })
  expect(await screens.frame('builder', 'you')).toEqual({ state: 'human' })
  expect(await screens.input('builder', 'you', id, [A])).toBe('lost')
  expect(await screens.input('builder', 'me', id, [A])).toBe('sent')
  expect(await takeovers.take('builder', 'you')).toMatchObject({ ok: false, code: 'busy' })
  expect(takeovers.heartbeat('builder', 'you', id)).toBe(false)
  expect(await takeovers.handBack('builder', 'you', id)).toBe(false)
  expect(await takeovers.handBack('builder', 'me', id)).toBe(true)
  expect(await takeovers.handBack('builder', 'me', id)).toBe(false)
  expect(await screens.input('builder', 'me', id, [A])).toBe('lost')
  expect(await holder(world)).toBe('agent')
  expect(rowsOf(db)).toMatchObject([{ state: 'ended', end_reason: 'handed_back' }])
  // The key that was held down is let go: down, then up.
  expect(server.input.map(({ bytes }) => [bytes[0], bytes[1]])).toEqual([[4, 1], [4, 0]]) // prettier-ignore
  await takeovers.close()
})

test.each(KEEPERS)('%s: two at the same moment, one gets it', async (_, make) => {
  const { takeovers } = start(make())
  const both = await clock.until(
    Promise.all([takeovers.take('builder', 'me'), takeovers.take('builder', 'you')]),
  )
  expect(both.filter(({ ok }) => ok)).toHaveLength(1)
  expect(both.find(({ ok }) => !ok)).toMatchObject({ code: 'busy' })
  await takeovers.close()
})

test.each(KEEPERS)(
  '%s: it ends when idle, at the limit, and when the page has gone',
  async (_, make) => {
    const world = make()
    const server = start(world)
    const { takeovers, screens } = server
    for (const [reason, minutes, types, beats] of [
      ['idle', 6, false, true],
      ['limit', 31, true, true],
      ['left', 1, true, false],
    ] as const) {
      const id = await taken(server)
      for (let s = 0; s < minutes * 60; s += 20) {
        await clock.pass(20_000)
        if (types) await screens.input('builder', 'me', id, [A])
        if (beats) takeovers.heartbeat('builder', 'me', id)
        await takeovers.tick()
      }
      expect(rowsOf(db).at(-1)).toMatchObject({ state: 'ended', end_reason: reason })
      expect(await holder(world)).toBe('agent')
    }
    await takeovers.close()
  },
)

test.each(KEEPERS)(
  '%s: a stop of Score gives it back; one that only the record knows ends too',
  async (_, make) => {
    const world = make()
    const server = start(world)
    await taken(server)
    server.screens.close()
    await server.takeovers.tick()
    expect(rowsOf(db)).toMatchObject([{ state: 'ended', end_reason: 'lost' }])
    await taken(server)
    await server.takeovers.close()
    expect(rowsOf(db).at(-1)).toMatchObject({ state: 'ended', end_reason: 'restart' })
    expect(await holder(world)).toBe('agent')
  },
)

test('R6-7e: each keeper ends only its own take-overs, though they share a table', async () => {
  const hermes = start(hermesWorld(folder.paths.folder))
  await taken(hermes)
  // Score's own starts beside it, looks at its rows and stops.
  const own = start(scoreWorld(clock))
  await own.takeovers.tick()
  await taken(own)
  await hermes.takeovers.tick()
  await own.takeovers.close()
  expect(rowsOf(db)).toMatchObject([{ state: 'active' }, { state: 'ended', end_reason: 'restart' }])
  await hermes.takeovers.close()
})

test('after a restart nobody holds a desk of Score’s, and the row ends at the first look', async () => {
  await taken(start(scoreWorld(clock)))
  // Score is killed here: nothing is given back.
  const world = scoreWorld(clock)
  const next = start(world)
  expect(rowsOf(db)).toMatchObject([{ state: 'releasing', end_reason: 'restart' }])
  await next.takeovers.tick()
  expect(rowsOf(db)).toMatchObject([{ state: 'ended', end_reason: 'restart' }])
  expect(await holder(world)).toBe('agent')
  await next.takeovers.close()
})
