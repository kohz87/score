import { existsSync, linkSync, lstatSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { deskPlace, prepareDesk, takeSockets } from '../../src/desks/desk-folder.ts'
import { IDLE_MS } from '../../src/desks/desks.ts'
import { GOOD, madeUpWorld, never, realSocket, shortFolder } from './made-up.ts'

let socket: Awaited<ReturnType<typeof realSocket>>
beforeAll(async () => void (socket = await realSocket(shortFolder())))
afterAll(() => socket.close())

async function ready(
  ...args: Parameters<typeof madeUpWorld> extends [string, ...infer R] ? R : never
) {
  const world = madeUpWorld(socket.path, ...args)
  const { desks } = world.server()
  await world.clock.until(desks.cleanUp())
  return { ...world, desks }
}

test('two that open one desk get the same start; it goes on when the first gives up, and ends when both do', async () => {
  const { clock, desks, started, computer } = await ready()
  const first = new AbortController()
  const one = desks.open('lead', first.signal)
  const two = desks.open('lead', never)
  expect(desks.state('lead')).toEqual({ state: 'starting', reason: null })
  first.abort()
  await expect(one).rejects.toThrow('stopped before it was on')
  const paths = await clock.until(two)
  expect(started).toHaveLength(1)
  expect(desks.state('lead')).toEqual({ state: 'running', reason: null })
  for (const path of [paths.rfb, paths.control, paths.proxy])
    expect(lstatSync(path).isSocket()).toBe(true)

  const gone = new AbortController()
  const three = desks.open('builder', gone.signal)
  await clock.pass(10)
  gone.abort()
  await expect(three).rejects.toThrow()
  await clock.pass(1000)
  expect(desks.state('builder')).toEqual({ state: 'off', reason: null })
  expect(computer.processes.size).toBe(2)
})

test('the fourth waits, says so, and starts when one goes off; a signal ends the wait', async () => {
  const { clock, desks } = await ready()
  for (const id of ['lead', 'builder', 'reviewer']) await clock.until(desks.open(id, never))
  const waits = new AbortController()
  const fourth = desks.open('designer', waits.signal)
  const fifth = desks.open('shared', never)
  await clock.pass(5000)
  expect(desks.state('designer')).toEqual({
    state: 'starting',
    reason: 'Three screens are already on. This one waits.',
  })
  waits.abort()
  await expect(fourth).rejects.toThrow()
  await clock.pass(1)
  expect(desks.state('designer').state).toBe('off')
  expect(await clock.until(desks.stop('lead'))).toBe('gone')
  await clock.until(fifth)
  expect(desks.state('shared').state).toBe('running')
})

test('it goes off after 15 minutes without use, and never while a person has it or a tool runs', async () => {
  const { clock, desks, inUse } = await ready()
  await clock.until(desks.open('lead', never))
  await clock.pass(IDLE_MS - 1000)
  desks.used('lead')
  await clock.pass(IDLE_MS - 1000)
  expect(desks.state('lead').state).toBe('running')
  inUse.add('lead')
  await clock.pass(10 * IDLE_MS)
  expect(desks.state('lead').state).toBe('running')
  inUse.clear()
  await clock.pass(2 * IDLE_MS)
  expect(desks.state('lead')).toEqual({ state: 'off', reason: null })
})

test('looking where a screen is starts nothing and isn’t a use', async () => {
  const { clock, desks, started } = await ready()
  expect(desks.pathsOf('lead')).toBeNull()
  expect(started).toHaveLength(0)
  const paths = await clock.until(desks.open('lead', never))
  await clock.pass(IDLE_MS - 1000)
  expect(desks.pathsOf('lead')).toEqual(paths)
  await clock.pass(2000)
  expect(desks.pathsOf('lead')).toBeNull()
})

test('after a crash the next open starts it; three in ten minutes, and it waits for the person', async () => {
  const { clock, desks, started } = await ready()
  for (let n = 1; n <= 3; n += 1) {
    await clock.until(desks.open('lead', never))
    started.at(-1)!.end(12)
    await clock.pass(1000)
    expect(desks.state('lead').state).toBe(n < 3 ? 'off' : 'unavailable')
  }
  expect(desks.state('lead').reason).toMatch(/^The browser ended by itself\. .*“Try again”/)
  await clock.pass(3_600_000)
  await expect(desks.open('lead', never)).rejects.toThrow('Try again')
  desks.tryAgain('lead')
  await clock.until(desks.open('lead', never))
  // Crashes far apart don't add up.
  for (let n = 0; n < 5; n += 1) {
    started.at(-1)!.end(12)
    await clock.pass(11 * 60_000)
    await clock.until(desks.open('lead', never))
  }
})

test('one that never says ready is ended', async () => {
  const { clock, desks, computer } = await ready([{ ...GOOD, readyMs: Infinity }])
  await expect(clock.until(desks.open('lead', never))).rejects.toThrow('didn’t come up in time')
  expect(computer.processes.size).toBe(0)
})

test('stop gives the browser time to store its sign-ins, and kills it when it takes too long', async () => {
  const { clock, desks, computer } = await ready([{ ...GOOD, quietMs: 3000 }, { ...GOOD, quietMs: Infinity }]) // prettier-ignore
  for (const took of [3000, 5000]) {
    await clock.until(desks.open('lead', never))
    const from = clock.now()
    expect(await clock.until(desks.stop('lead'))).toBe('gone')
    expect(clock.now() - from).toBeGreaterThanOrEqual(took)
    expect(clock.now() - from).toBeLessThan(took + 100)
    expect(computer.processes.size).toBe(0)
  }
})

test('one that can’t be ended is unconfirmed, starts no second one, and is tried until it is gone', async () => {
  const { clock, desks, computer } = await ready([{ ...GOOD, quietMs: Infinity }], { deaf: 8 })
  await clock.until(desks.open('lead', never))
  expect(await clock.until(desks.stop('lead'))).toBe('unconfirmed')
  expect(desks.state('lead').state).toBe('unavailable')
  await expect(desks.open('lead', never)).rejects.toThrow('may still be running')
  await clock.pass(10 * 60_000)
  expect(computer.processes.size).toBe(0)
  expect(desks.state('lead')).toEqual({ state: 'off', reason: null })
})

test('what isn’t there is never replaced by something weaker: nothing starts', async () => {
  const world = madeUpWorld(socket.path)
  const refused = async (change: Parameters<typeof world.server>[0], why: RegExp, id = 'lead') => {
    const { desks } = world.server(change)
    await world.clock.until(desks.cleanUp())
    await expect(desks.open(id, never)).rejects.toThrow(why)
  }
  await refused({ probed: () => ({ ready: false, reason: 'Google Chrome isn’t installed.' }) }, /Chrome/) // prettier-ignore
  await refused({ bwrap: () => ({ ok: false, reason: 'bwrap isn’t installed.' }) }, /bwrap/)
  await refused({ python: () => null }, /couldn’t be started/)
  await refused({ sharedAllowed: () => false }, /until you have agreed/, 'shared')
  await refused({ forbidden: [world.base] }, /must not see/)
  const units = { ready: () => false, nameOf: () => '', list: () => Promise.resolve([]) }
  const wrap = () => expect.fail('it was wrapped') as never
  await refused({ units: { ...units, wrap, kill: () => Promise.resolve() } }, /limit how much memory/) // prettier-ignore
  expect(world.computer.commands).toEqual([])
  expect(world.listening.size).toBe(0)
})

test('until it is known what an earlier start left, no desk starts', async () => {
  const world = madeUpWorld(socket.path)
  const { deps } = { deps: { answers: false } }
  const units = {
    ...{ ready: () => true, wrap: <T>(_id: string, command: T) => command, nameOf: () => 'unit' },
    ...{ list: () => Promise.resolve(deps.answers ? [] : null), kill: () => Promise.resolve() },
  }
  const { desks } = world.server({ units })
  await world.clock.until(desks.cleanUp())
  await expect(desks.open('lead', never)).rejects.toThrow('still looking')
  deps.answers = true
  await world.clock.pass(120_000)
  await world.clock.until(desks.open('lead', never))
})

test('a socket that the box swaps for a link to another desk’s leads nowhere else (NEW)', async () => {
  const { clock, desks, started, base } = await ready()
  const mine = await clock.until(desks.open('lead', never))
  const shared = await clock.until(desks.open('shared', never))
  const before = lstatSync(mine.control)
  unlinkSync(join(started[0]!.box, 'control.sock'))
  symlinkSync(shared.control, join(started[0]!.box, 'control.sock'))
  expect(lstatSync(mine.control).ino).toBe(before.ino)
  expect(lstatSync(mine.control).isSocket()).toBe(true)
  // The box sees none of the names that Score uses.
  expect(mine.folder.startsWith(started[0]!.box)).toBe(false)
  // Whatever it leaves there is gone before the next start.
  await clock.until(desks.stop('lead'))
  await clock.until(desks.open('lead', never))
  expect(lstatSync(join(base, 'desks/lead/box/control.sock')).isSocket()).toBe(true)
})

test('a link in the place of a socket is refused, and no name for it is left', () => {
  const base = shortFolder()
  const place = deskPlace(base, 'lead', [])
  prepareDesk(base, place)
  for (const path of Object.values(place.inside)) linkSync(socket.path, path)
  unlinkSync(place.inside.control)
  // To a real socket, so that following it would look right.
  symlinkSync(socket.path, place.inside.control)
  expect(() => takeSockets(place, '/')).toThrow('something else than its sockets')
  expect(existsSync(place.paths.control)).toBe(false)
})

test('the profile stays between uses and goes with “Forget this browser”, only while it is off', async () => {
  const { clock, desks, started } = await ready()
  await clock.until(desks.open('shared', never))
  const kept = join(started[0]!.box, 'profile', 'Cookies')
  writeFileSync(kept, 'made up')
  await expect(desks.forget('shared')).rejects.toThrow('off first')
  await clock.until(desks.stop('shared'))
  await clock.until(desks.open('shared', never))
  expect(existsSync(kept)).toBe(true)
  await clock.until(desks.stop('shared'))
  await desks.forget('shared')
  expect(existsSync(kept)).toBe(false)
})
