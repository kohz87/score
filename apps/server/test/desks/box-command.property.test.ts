import fc from 'fast-check'
import { readdirSync, readFileSync } from 'node:fs'
import { totalmem } from 'node:os'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, test, vi } from 'vitest'
import {
  APP,
  appMemoryGb,
  CONNECTOR,
  createDeskUnits,
  sharedMemoryGb,
} from '../../src/desks/box/desk-units.ts'
import { DESK_PROGRAM, deskConfinement } from '../../src/desks/box/start.ts'
import { BROWSER_SWITCHES, browserArgs, screenArgs } from '../../src/desks/box/switches.ts'
import { deskPlace } from '../../src/desks/desk-folder.ts'
import { confinedCommand, RULES_FILE } from '../../src/runtimes/confine/args.ts'
import { INSTALLATION } from '../score/docker-made-up.ts'

const programs = {
  node: '/srv/node/bin/node',
  screen: '/usr/bin/Xvnc',
  browser: '/opt/google/chrome/chrome',
}

test('the command of any desk: no network, no variable of the server, one plan, only its own folder writable', () => {
  vi.stubEnv('SCORE_HOME', '/made/up/home')
  vi.stubEnv('DISPLAY', ':77')
  const part = fc.stringMatching(/^[A-Za-z0-9_][A-Za-z0-9._-]{0,20}$/)
  fc.assert(
    fc.property(part, part, (folder, id) => {
      const place = deskPlace(`/srv/${folder}`, id, [])
      const confinement = deskConfinement(id, place, programs)
      const { args, env } = confinedCommand('/usr/bin/bwrap', confinement)
      expect(env).toEqual({})
      const at = args.indexOf('--')
      const [options, program] = [args.slice(0, at), args.slice(at + 1)]
      expect(options).not.toContain('--share-net')
      expect(options.filter((option) => option === '--bind')).toHaveLength(1)
      expect(options.slice(options.indexOf('--bind')).slice(1, 3)).toEqual([place.box, place.box])
      const set = options.flatMap((option, i) => (option === '--setenv' ? [options.slice(i + 1, i + 3)] : [])) // prettier-ignore
      expect(set).toEqual([
        ['PATH', '/usr/bin:/bin'],
        ['HOME', '/home/desk'],
        ['LANG', 'C.UTF-8'],
      ])
      expect(program.slice(0, 2)).toEqual([programs.node, DESK_PROGRAM])
      expect(program).toHaveLength(3)
      const plan = JSON.parse(program[2]!) as { screen: object; browser: object }
      expect(plan).toMatchObject({
        screen: { file: programs.screen, args: screenArgs(':1', place.inside.rfb) },
        browser: { file: programs.browser, args: browserArgs(place.profile) },
        proxy: { port: 3128, socket: place.inside.proxy },
        hello: '{"id":0,"method":"Browser.getVersion"}\0',
      })
      // The names Score opens aren't told to the box.
      expect(args.join('\n')).not.toContain(place.paths.folder)
      expect(options).toContain(RULES_FILE[id === 'shared' ? 'shared' : 'agent'])
    }),
    { numRuns: 200 },
  )
  vi.unstubAllEnvs()
})

test('the switches of the trial are all there, each with a reason', () => {
  const names = BROWSER_SWITCHES.map(([name]) => name)
  const trial = readFileSync(new URL('../../../../docs/design/SPIKE-desk.md', import.meta.url), 'utf8') // prettier-ignore
  const wanted = /^Switches: `(.*)`$/m.exec(trial)![1]!.split(' ')
  expect(wanted).toHaveLength(19)
  // Chrome reads only the last list of features, so there is one, and it may name more than the trial's.
  const FEATURES = '--disable-features='
  const listed = names.filter((name) => name.startsWith(FEATURES))
  expect(listed).toHaveLength(1)
  const off = listed[0]!.slice(FEATURES.length).split(',')
  const trials = wanted
    .find((name) => name.startsWith(FEATURES))!
    .slice(FEATURES.length)
    .split(',')
  // Pages kept for "back" or made ready beforehand come without a request that could be held (R6-8).
  expect(off).toEqual([...trials, 'BackForwardCache', 'Prerender2'])
  for (const one of wanted.filter((name) => !/^--(proxy-server|disable-features)/.test(name)))
    expect(names).toContain(one)
  expect(new Set(names).size).toBe(names.length)
  for (const [, reason] of BROWSER_SWITCHES) expect(reason.length).toBeGreaterThan(10)
  expect(names.filter((name) => !wanted.includes(name) && name !== listed[0]))
    .toMatchInlineSnapshot(`
    [
      "--no-sandbox",
      "--remote-debugging-pipe",
      "--window-position=0,0",
      "--window-size=1440,900",
      "--proxy-server=http://127.0.0.1:3128",
      "--hide-crash-restore-bubble",
      "--disable-extensions",
      "--disable-gpu",
    ]
  `)
})

test('the browser’s rules, and the one that only an agent’s desk has', () => {
  const read = (path: string) => JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>
  const { PasswordManagerEnabled, ...both } = read(RULES_FILE.agent)
  // A person may let their own browser keep a password; an agent's must not offer it.
  expect(PasswordManagerEnabled).toBe(false)
  expect(read(RULES_FILE.shared)).toEqual(both)
  expect(both).toEqual({
    // No file of the box, no settings, no developer pages.
    URLBlocklist: ['file://*', 'chrome://*', 'devtools://*'],
    // 3: none at all.
    DownloadRestrictions: 3,
    // Without the window for choosing a file nothing can be uploaded.
    AllowFileSelectionDialogs: false,
    PrintingEnabled: false,
    // The browser itself is signed in nowhere; pages may be.
    BrowserSignin: 0,
  })
})

test('nobody else writes a browser’s switches or its rules', () => {
  const root = fileURLToPath(new URL('../../src/', import.meta.url))
  const holders = readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name))
    .filter((path) =>
      /--no-sandbox|--remote-debugging|--user-data-dir|--proxy-server|URLBlocklist/.test(
        readFileSync(path, 'utf8'),
      ),
    )
    .map((path) => relative(root, path))
  // The coding agents' note only tells them how their own browser tests start (AB-18); it starts none.
  const note = 'runtimes/coding/agent-box/note.ts'
  expect(holders.filter((path) => path !== note).sort()).toEqual([
    'desks/box/rules-agent.json',
    'desks/box/rules-shared.json',
    'desks/box/switches.ts',
  ])
  expect(
    readFileSync(join(root, note), 'utf8')
      .match(/--[a-z][a-z-]+|URLBlocklist/g)
      ?.sort(),
  ).toEqual(['--no-sandbox', '--no-sandbox'])
})

test('an app may have a quarter of the memory, from 4 to 8 GB in whole ones', () => {
  fc.assert(
    fc.property(fc.integer({ min: 0, max: 512 * 1024 }), (mb) => {
      const gb = appMemoryGb(mb * 1024 ** 2)
      expect([4, 5, 6, 7, 8]).toContain(gb)
      if (gb > 4) expect(gb * 4 * 1024).toBeLessThanOrEqual(mb)
      if (gb < 8) expect((gb + 1) * 4 * 1024).toBeGreaterThan(mb)
    }),
  )
})

test('LW-s9: all apps and desks together have at most half of the memory, of any computer from 2 GB on', () => {
  fc.assert(
    fc.property(fc.integer({ min: 2 * 1024, max: 512 * 1024 }), (mb) => {
      const gb = sharedMemoryGb(mb * 1024 ** 2)
      expect(gb).toBeGreaterThanOrEqual(1)
      expect(gb * 2 * 1024).toBeLessThanOrEqual(mb)
    }),
  )
})

test('LW-s9: apps and desks are in one slice, whose limit must hold before either is ready; an app ends before a desk, and a connector has no part in it', async () => {
  const shared = sharedMemoryGb(totalmem())
  const slices: string[] = []
  for (const [kind, early] of [
    [undefined, 700],
    [APP, 900],
  ] as const) {
    const asked: string[][] = []
    let common = 'max'
    const own = kind === undefined ? 3 : APP.memoryGb
    const units = createDeskUnits(
      (_file, args) => {
        asked.push(args)
        const stdout = `${own * 1024 ** 3}\n0\n1024\n200000 100000\n${common}\n0\n${early}\n`
        return Promise.resolve({ code: 0, stdout, stderr: '' })
      },
      INSTALLATION,
      '/run/user/7',
      kind,
    )
    // systemd took it without a word, and the kernel holds nothing to it.
    await units.test()
    expect(units.ready()).toBe(false)
    common = String(shared * 1024 ** 3)
    await units.test()
    expect(units.ready()).toBe(true)
    const [set, start] = asked
    expect(set!.slice(0, 3)).toEqual(['--user', 'set-property', '--runtime'])
    expect(set!.slice(4)).toEqual([`MemoryMax=${shared}G`, 'MemorySwapMax=0'])
    slices.push(set![3]!)
    const { args } = units.wrap(crypto.randomUUID(), { file: '/bin/x', args: [], env: {} })
    for (const line of [start!, args]) {
      expect(line).toContain(`--slice=${set![3]}`)
      expect(line[line.indexOf('-n') + 1]).toBe(String(early))
    }
  }
  expect(slices[0]).toBe(slices[1])
  const alone: string[][] = []
  const units = createDeskUnits(
    (_file, args) => (alone.push(args), Promise.resolve({ code: 0, stdout: '', stderr: '' })),
    INSTALLATION,
    '/run/user/7',
    CONNECTOR,
  )
  await units.test()
  expect(alone).toHaveLength(1)
  expect(alone.flat().join(' ')).not.toMatch(/--slice|choom/)
})

test('a desk’s unit has its own name and limits, and only units with that name are listed or killed', async () => {
  const asked: string[][] = []
  let answer = ''
  const run = (file: string, args: string[]) => {
    asked.push([file, ...args])
    return Promise.resolve({ code: 0, stdout: answer, stderr: '' })
  }
  const units = createDeskUnits(run, INSTALLATION, '/run/user/7')
  await units.test()
  expect(units.ready()).toBe(false)
  answer = `${3 * 1024 ** 3}\n0\n1024\n200000 100000\n${sharedMemoryGb(totalmem()) * 1024 ** 3}\n0\n700\n`
  await units.test()
  expect(units.ready()).toBe(true)
  const id = crypto.randomUUID()
  const { args, env } = units.wrap(id, { file: '/usr/bin/bwrap', args: ['x'], env: {} })
  expect(env).toEqual({ XDG_RUNTIME_DIR: '/run/user/7' })
  expect(args.slice(args.indexOf('--'))).toEqual([
    '--',
    '/usr/bin/env',
    '-i',
    ...['/usr/bin/choom', '-n', '700', '--'],
    '/usr/bin/bwrap',
    'x',
  ])
  expect(args.filter((arg) => arg.startsWith('--property='))).toEqual(
    ['MemoryMax=3G', 'MemorySwapMax=0', 'TasksMax=1024', 'CPUQuota=200%'].map((one) => `--property=${one}`), // prettier-ignore
  )
  const mine = units.nameOf(id)
  expect(args).toContain(`--unit=${mine}`)
  const locals = mine.replace('-d-', '-l-')
  answer = [mine, locals, 'other.scope', ''].join(' loaded active running\n')
  expect(await units.list()).toEqual([mine])
  asked.length = 0
  await units.kill(locals)
  expect(asked).toEqual([])
  expect(() => units.nameOf('../x')).toThrow()
})
