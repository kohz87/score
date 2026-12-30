import fc from 'fast-check'
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, expect, test, vi } from 'vitest'
import {
  BUS_ADDRESS,
  DESK_PROGRAM,
  desktopConfinement,
  DESKTOP_PROGRAMS,
  NO_DRIVER,
  ROOM_BYTES,
} from '../../../src/desks/box/desktop.ts'
import { DRIVER_TOOLS } from '../../../src/desks/box/switches.ts'
import { deskPlace, prepareDesk } from '../../../src/desks/desk-folder.ts'
import { TURNED_OFF } from '../../../src/desks/desks.ts'
import { DeskError, SHARED_DESK, type ScreenKind } from '../../../src/desks/types.ts'
import { confinedCommand } from '../../../src/runtimes/confine/args.ts'
import { localPrograms } from '../../../src/runtimes/confine/open-bound.ts'
import { madeUpWorld, never, realSocket, shortFolder } from '../made-up.ts'

const programs = { ...DESKTOP_PROGRAMS, node: '/srv/node/bin/node', driver: '/srv/driver/bin/it' }

interface Plan {
  files: { text: string }[]
  screen: { args: string[] }
  env: Record<string, string>
  bus: { args: string[] }
  driver: { env: Record<string, string> }
}

test('LD-6, LD-25: the command of any desktop: no network, a bus of its own, and no folder of this computer writable', () => {
  vi.stubEnv('DISPLAY', ':77')
  vi.stubEnv('DBUS_SESSION_BUS_ADDRESS', 'unix:path=/run/user/1000/bus')
  const part = fc.stringMatching(/^[A-Za-z0-9_][A-Za-z0-9._-]{0,20}$/)
  fc.assert(
    fc.property(part, part, (folder, id) => {
      const base = '/srv/' + folder
      const place = deskPlace(base, id, [], 'desktop')
      const { args, env } = confinedCommand('/usr/bin/bwrap', desktopConfinement(place, programs))
      expect(env).toEqual({})
      const at = args.indexOf('--')
      const [options, program] = [args.slice(0, at), args.slice(at + 1)]
      expect(options).not.toContain('--share-net')
      expect(options.filter((option) => /^--(dev-)?bind|overlay/.test(option))).toEqual([])
      const rooms = options.flatMap((option, at) => (option === '--tmpfs' ? [options.slice(at - 2, at + 2)] : [])) // prettier-ignore
      expect(rooms.slice(0, 3)).toEqual(
        ['/dev/shm', '/tmp', '/home'].map((path) => [
          '--size',
          String(ROOM_BYTES),
          '--tmpfs',
          path,
        ]),
      )
      // The last holds the browser's rules, and is closed again.
      expect(rooms.slice(3).map(([, , , path]) => path)).toEqual(['/etc/opt'])
      const set = Object.fromEntries(options.flatMap((option, i) => (option === '--setenv' ? [options.slice(i + 1, i + 3)] : []))) as Record<string, string> // prettier-ignore
      expect(set).toEqual({ PATH: '/usr/bin:/bin', HOME: '/home/desk', LANG: 'C.UTF-8' })
      expect(BUS_ADDRESS).toMatch(/^unix:path=\/home\/desk\//)
      expect(program.slice(0, 2)).toEqual([programs.node, DESK_PROGRAM])
      expect(program).toHaveLength(3)
      const plan = JSON.parse(program[2]!) as Plan
      expect(plan.env).toEqual({
        ...{ DBUS_SESSION_BUS_ADDRESS: BUS_ADDRESS, XDG_RUNTIME_DIR: '/home/desk' },
        ...{ http_proxy: 'http://127.0.0.1:3128', https_proxy: 'http://127.0.0.1:3128' },
      })
      expect(plan.bus.args).toContain('--address=' + BUS_ADDRESS)
      expect(plan.driver.env).toMatchObject({
        CUA_DRIVER_RS_TELEMETRY_ENABLED: 'false',
        CUA_DRIVER_RS_UPDATE_CHECK: 'false',
      })
      for (const off of ['-SendCutText=0', '-AcceptCutText=0']) expect(plan.screen.args).toContain(off) // prettier-ignore
      // The names Score opens aren't told to the box.
      expect(args.join('\n')).not.toContain(place.paths.folder)
      expect(relative(deskPlace(base, id, []).box, place.box)).toBe('../desktop')
    }),
    { numRuns: 200 },
  )
  vi.unstubAllEnvs()
})

test('the driver may use what Score calls and nothing else', () => {
  const place = deskPlace('/srv', 'a', [], 'desktop')
  const plan = JSON.parse(desktopConfinement(place, programs).args[1]!) as Plan
  expect(plan.files.map(({ text }) => JSON.parse(text) as unknown)).toEqual([
    { allow: { tools: DRIVER_TOOLS } },
  ])
  const never = /clipboard|record|script|browser|config|install/
  expect(DRIVER_TOOLS.filter((tool) => never.test(tool))).toEqual([])
})

test('LD-6: nothing but the box starts the driver, and one file names the place it comes from', () => {
  const root = fileURLToPath(new URL('../../../src/', import.meta.url))
  const files = readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && /\.(ts|mjs|json)$/.test(entry.name))
    .map((entry) => join(entry.parentPath, entry.name))
    .map((path) => [relative(root, path), readFileSync(path, 'utf8')] as const)
    // Generated from Hermes' own settings, whose words name the driver that Hermes has.
    .filter(([path]) => path !== 'hermes/live/config-index.json')
  const holders = (what: RegExp) =>
    files.flatMap(([path, text]) => (what.test(text) ? [path] : [])).sort()
  expect(holders(/CUA_DRIVER_|--legacy-mcp/)).toEqual(['desks/box/switches.ts'])
  const [desktop, start, switches] = ['desktop', 'start', 'switches'].map((n) => 'desks/box/' + n + '.ts') // prettier-ignore
  expect(holders(/\bdriver(Args|Env)\b/)).toEqual([desktop, switches])
  expect(holders(/\bdesktopConfinement\b/)).toEqual([desktop, start])
  // Decision 264; `scripts/desktop-driver-static.test.mjs` says who may ask for it.
  expect(holders(/trycua|cua-driver/i)).toEqual(['desks/desktop/driver/pin.ts'])
  expect(DESKTOP_PROGRAMS.driver).toBe(null)
})

let socket: Awaited<ReturnType<typeof realSocket>>
beforeAll(async () => void (socket = await realSocket(shortFolder())))
afterAll(() => socket.close())

const desktop = { ...DESKTOP_PROGRAMS, node: localPrograms().node }

test('without a driver a desktop says that it isn’t set up, starts nothing and leaves no row', async () => {
  const world = madeUpWorld(socket.path)
  for (const change of [{}, { desktop }]) {
    const { desks } = world.server({ kindOf: () => 'desktop', ...change })
    await desks.cleanUp()
    await expect(world.clock.until(desks.open('builder', never))).rejects.toThrow(NO_DRIVER)
  }
  expect(world.started).toEqual([])
  expect(world.rows.open()).toEqual([])
})

test('LD-16: each start has a copy of the driver of its own, in a folder that the box can’t write; without one nothing starts', async () => {
  const world = madeUpWorld(socket.path)
  const folders: string[] = []
  let gone = false
  const { desks } = world.server({
    ...{ kindOf: () => 'desktop', desktop: { ...desktop, driver: null } },
    async giveDriver(folder) {
      if (gone) throw new DeskError('It isn’t as it was.')
      expect(readdirSync(folder)).toEqual([])
      folders.push(folder)
      writeFileSync(join(folder, 'driver'), 'made up', { mode: 0o500 })
      return Promise.resolve(join(folder, 'driver'))
    },
  })
  await desks.cleanUp()
  for (let i = 0; i < 2; i += 1) {
    await world.clock.until(desks.open('builder', never))
    await world.clock.until(desks.stop('builder'))
  }
  const { box, program } = deskPlace(world.base, 'builder', [], 'desktop')
  expect(folders).toEqual([program, program])
  expect(relative(box, program)).toBe('../program')
  gone = true
  await expect(world.clock.until(desks.open('builder', never))).rejects.toThrow(
    'It isn’t as it was.',
  )
  expect(world.started).toHaveLength(2)
  expect([world.rows.open(), [...world.listening]]).toEqual([[], []])
})

test('LD-21: whose screen was turned off starts none, also when its start still waits for a place or for its program', async () => {
  const world = madeUpWorld(socket.path)
  const on = new Set(['a', 'b', 'c', 'late', 'slow'])
  let copied: (() => void) | null = null
  const { desks } = world.server({
    ...{ kindOf: (id) => (on.has(id) ? 'desktop' : null), desktop: { ...desktop, driver: null } },
    async giveDriver(folder) {
      if (folder.includes('/slow/')) await new Promise<void>((resolve) => (copied = resolve))
      return join(folder, 'driver')
    },
  })
  await desks.cleanUp()
  const open = (id: string) => desks.open(id, never).catch((error: unknown) => String(error))
  await world.clock.until(Promise.all([open('a'), open('b')]))
  const slow = open('slow')
  await expect.poll(() => copied).not.toBeNull()
  expect(desks.state('slow').state).toBe('starting')
  const late = open('late')
  expect(desks.state('late')).toMatchObject({ reason: expect.stringContaining('waits') as string })
  on.delete('slow')
  on.delete('late')
  const stopped = desks.stop('slow')
  copied!()
  expect(await world.clock.until(stopped)).toBe('gone')
  expect(await world.clock.until(slow)).toMatch(/was stopped before it was on/)
  // Its place is free now, and it is asked again before anything starts.
  expect(await world.clock.until(late)).toContain(TURNED_OFF)
  expect(await world.clock.until(open('c'))).not.toContain('off')
  expect(world.started.map(({ desk }) => desk)).toEqual(['a', 'b', 'c'])
  on.clear()
  expect(await open('late')).toContain(TURNED_OFF)
  expect([desks.whyNot('late'), desks.state('late').reason]).toEqual(['switched_off', TURNED_OFF])
  await world.clock.until(desks.close())
  expect(world.wrong).toEqual([])
})

test('LD-7: a desktop never sees the profile of the same agent’s browser and starts empty; the shared desk is always a browser', async () => {
  const world = madeUpWorld(socket.path)
  let kind: ScreenKind = 'browser'
  const asked: string[] = []
  const { desks } = world.server({
    kindOf: () => kind,
    probed: (of) => (asked.push(of), { ready: true, reason: null }),
    desktop: { ...desktop, driver: '/usr/bin/env' },
  })
  await desks.cleanUp()
  const open = async (id: string) => {
    await world.clock.until(desks.open(id, never))
    return world.started.at(-1)!.box
  }
  const stop = () => world.clock.until(desks.stop('builder'))
  const browser = await open('builder')
  writeFileSync(join(browser, 'profile', 'sign-in'), 'made up')
  await stop()
  kind = 'desktop'
  const first = await open('builder')
  expect(relative(browser, first)).toBe('../desktop')
  expect(existsSync(join(first, 'profile'))).toBe(false)
  writeFileSync(join(first, 'left'), 'by a program')
  await stop()
  expect(await open('builder')).toBe(first)
  expect(existsSync(join(first, 'left'))).toBe(false)
  expect(readFileSync(join(browser, 'profile', 'sign-in'), 'utf8')).toBe('made up')
  expect(asked.at(-1)).toBe('desktop')
  expect(await open(SHARED_DESK)).toMatch(/\/box$/)
  expect(asked.at(-1)).toBe('browser')
  await world.clock.until(desks.close())
  expect(world.wrong).toEqual([])
})

test('LD-7: a link that a program left in a desktop’s folder is removed as a link', () => {
  const base = shortFolder()
  const kept = join(base, 'kept')
  mkdirSync(kept)
  writeFileSync(join(kept, 'file'), 'stays')
  const place = deskPlace(base, 'builder', [], 'desktop')
  prepareDesk(base, place)
  symlinkSync(kept, join(place.box, 'way'))
  prepareDesk(base, place)
  expect(readdirSync(place.box)).toEqual([])
  // Or in the place of the folder itself.
  rmSync(place.box, { recursive: true })
  symlinkSync(kept, place.box)
  prepareDesk(base, place)
  expect(readdirSync(place.box)).toEqual([])
  expect(readFileSync(join(kept, 'file'), 'utf8')).toBe('stays')
})
