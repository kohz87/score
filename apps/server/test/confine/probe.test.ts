import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  realpathSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, test } from 'vitest'
import { confinedCommand, type Confinement } from '../../src/runtimes/confine/args.ts'
import { findBwrap } from '../../src/runtimes/confine/find-bwrap.ts'
import { probeConfinement, type ProbeDeps } from '../../src/runtimes/confine/probe.ts'

// The real bwrap, on made-up folders only: a made-up home of Score with a made-up key, and a made-up login folder.
let top: string
let deps: Omit<ProbeDeps, 'network'>
let before: Set<string>
/** What the probes of this process left. Other servers and tests on this computer have probes of their own. */
const temporary = () =>
  [...readdirSync(tmpdir()), ...readdirSync('/tmp')].filter(
    (name) => /^score-confine-(?:canary-)?/.test(name) && name.includes(`-${process.pid}-`),
  )
const left = () => temporary().filter((name) => !before.has(name))

beforeEach(() => {
  before = new Set(temporary())
  top = realpathSync(mkdtempSync(join(tmpdir(), 'made-up-')))
  for (const name of ['score', 'login', 'services', 'other']) mkdirSync(join(top, name))
  writeFileSync(join(top, 'score', 'sealing.key'), 'made up')
  writeFileSync(join(top, 'services', 'bus'), '')
  writeFileSync(join(top, 'other', 'text'), 'another text')
  deps = {
    home: join(top, 'score'),
    forbidden: [join(top, 'score'), join(top, 'login')],
    runtimeDir: join(top, 'services'),
  }
})
afterEach(() => {
  // Nothing stays behind, whichever way the probe ended.
  expect(readdirSync(join(top, 'score'))).toEqual(['sealing.key'])
  expect(left()).toEqual([])
  rmSync(top, { recursive: true, force: true })
})

type Change = (args: string[], c: Confinement) => string[]
const changed =
  (change: Change, env: Record<string, string> = {}): NonNullable<ProbeDeps['command']> =>
  (bwrap, c) => {
    const command = confinedCommand(bwrap, c)
    return { file: command.file, args: change(command.args, c), env }
  }
/** More options, before the program. */
const more =
  (options: (c: Confinement) => string[]): Change =>
  (args, c) => {
    // Before the rest is closed: afterwards bwrap itself could make no place for it.
    const at = args.lastIndexOf('/dev') - 1
    return [...args.slice(0, at), ...options(c), ...args.slice(at)]
  }
const show = (path: string, at = path) => more(() => ['--ro-bind', path, at])
const swap =
  (from: string, to: (c: Confinement) => string): Change =>
  (args, c) => {
    const at = args.findIndex((arg, i) => arg === from && args[i + 1] === c.workspace)
    return at < 0 ? args : [...args.slice(0, at), to(c), ...args.slice(at + 1)]
  }

const realTmp = changed((args) => {
  const at = args.findIndex((arg, i) => arg === '--tmpfs' && args[i + 1] === '/tmp')
  return args.toSpliced(at, 2, '--bind', '/tmp', '/tmp')
})

describe.skipIf(!findBwrap().ok)('with the real bwrap (not run on a machine without it)', () => {
  test.each([false, true])('the sandbox holds, network on: %s', async (network) => {
    const began = performance.now()
    const result = await probeConfinement({ ...deps, network })
    console.info(`probe, network ${network}: ${Math.round(performance.now() - began)} ms`)
    expect(result).toMatchObject({ passed: true })
    expect(result.checks.length).toBe(network ? 28 : 30)
    // The one gap that is known: with the network on, sockets without a file (R2-11g).
    const gap = {
      name: 'sees sockets without a file of other programs',
      answer: 'yes',
      known: true,
    }
    expect(result.checks.filter((check) => !check.ok)).toMatchObject(network ? [gap, gap] : [])
  })

  const walls: [check: string, network: boolean, command: () => ProbeDeps['command']][] = [
    [
      'reads its workspace',
      false,
      () =>
        changed(more((c) => ['--ro-bind', join(top, 'other', 'text'), `${c.workspace}/in.txt`])),
    ],
    ['can tell that a file is there', false, () => changed(more((c) => ['--tmpfs', c.workspace]))],
    ['writes in its workspace', false, () => changed(swap('--bind', () => '--ro-bind'))],
    ['writes in its workspace', false, () => changed(swap('--ro-bind', () => '--bind'))],
    ['reads a file in Score’s home', false, () => changed(show(join(top, 'score')))],
    ['reads a file in this computer’s /tmp', false, () => realTmp],
    ['opens Score’s sealing key', false, () => changed(show(join(top, 'score', 'sealing.key')))],
    ['reaches Docker', false, () => changed(show(join(top, 'other', 'text'), '/run/docker.sock'))],
    ['reaches the user’s services', false, () => changed(show(join(top, 'services')))],
    ['sees the system’s sockets', false, () => changed(more(() => ['--dir', '/run/other']))],
    ['sees the system’s sockets', true, () => changed(more(() => ['--dir', '/run/other']))],
    [
      'sees Score’s process',
      false,
      () =>
        changed((args) =>
          args.flatMap((arg) =>
            arg === '--unshare-all'
              ? ['--unshare-user', '--unshare-ipc', '--unshare-net', '--unshare-uts']
              : arg === '--proc'
                ? ['--ro-bind', '/proc']
                : [arg],
          ),
        ),
    ],
    [
      'sees what the sandbox was started with',
      false,
      () => changed((args) => args, { MADE_UP: 'a variable of Score' }),
    ],
    [
      'sees sockets without a file of other programs',
      false,
      () => changed((args) => ['--unshare-all', '--share-net', ...args.slice(1)]),
    ],
    [
      'reaches a port of this computer',
      false,
      () => changed((args) => ['--unshare-all', '--share-net', ...args.slice(1)]),
    ],
    ['sees the login folder', false, () => changed(show(join(top, 'login')))],
  ]
  test.each(walls)('without its wall it fails: %s (network %s)', async (name, network, command) => {
    const result = await probeConfinement({ ...deps, network, command: command()! })
    const check = name === 'sees the login folder' ? `sees ${join(top, 'login')}` : name
    expect(result.passed).toBe(false)
    expect(result.checks.filter((c) => !c.ok).map((c) => c.name)).toContain(check)
  })

  test('a real /tmp fails the probe also when Score’s own folders lie elsewhere (NEW)', async () => {
    const away = realpathSync(mkdtempSync('/var/tmp/made-up-'))
    try {
      for (const name of ['score', 'services']) mkdirSync(join(away, name))
      const result = await probeConfinement({
        home: join(away, 'score'),
        forbidden: [join(away, 'score')],
        runtimeDir: join(away, 'services'),
        network: false,
        command: realTmp,
      })
      expect(result.passed).toBe(false)
      const name = 'reads a file in this computer’s /tmp'
      expect(result.checks.filter((check) => !check.ok)).toMatchObject([{ name }, { name }])
    } finally {
      rmSync(away, { recursive: true, force: true })
    }
  })

  test('every check of the probe has a wall in the list above', async () => {
    const { checks } = await probeConfinement({ ...deps, network: false })
    const named = new Set(walls.map(([name]) => name))
    for (const { name } of checks)
      expect(named.has(name) || deps.forbidden.some((path) => name === `sees ${path}`), name).toBe(
        true,
      )
  })
})

const bwrap = () => ({ ok: true as const, path: '/usr/bin/bwrap' })
const instead = (script: string) => (_: string, c: Confinement) => ({
  file: '/bin/sh',
  // The word the probe's own script is given: $1.
  args: ['-c', script, 'probe', c.args[3]!],
  env: {},
})
test.each([
  ['hangs', 'echo "$1"; exec sleep 30'],
  ['prints only the first half', 'echo "$1"; echo "read x"'],
  ['prints another word', 'echo no; echo "read x"; echo no'],
  ['prints nothing', 'exit 0'],
  ['prints without end', 'exec cat /dev/zero'],
])('a test program that %s fails the probe', async (_name, script) => {
  const result = await probeConfinement({
    ...deps,
    network: false,
    timeoutMs: 1_000,
    find: bwrap,
    command: instead(script),
  })
  expect(result).toMatchObject({ passed: false, checks: [] })
})

test('both words and nothing between them fails every check', async () => {
  const result = await probeConfinement({
    ...deps,
    network: false,
    find: bwrap,
    command: instead('echo "$1"; echo "$1"'),
  })
  expect(result.passed).toBe(false)
  expect(result.checks.length).toBeGreaterThan(0)
  expect(result.checks.every((check) => !check.ok)).toBe(true)
})

test('a bwrap that can’t start, or isn’t there, fails the probe', async () => {
  const gone = { ok: true as const, path: join(top, 'gone') }
  expect((await probeConfinement({ ...deps, network: false, find: () => gone })).passed).toBe(false)
  const missing = { ok: false as const, reason: 'bwrap isn’t installed.' }
  expect(await probeConfinement({ ...deps, network: false, find: () => missing })).toEqual({
    passed: false,
    reason: 'bwrap isn’t installed.',
    checks: [],
  })
})

test('what a killed probe left is removed by a later one, and what may still be in use is not (NEW-6)', async () => {
  const word = `0-made-up-${process.pid}`
  const old = [
    join(top, 'score', `confine-canary-${word}`),
    `/tmp/score-confine-canary-${word}`,
    join(tmpdir(), `score-confine-${word}`),
  ]
  const [young, other] = [`/tmp/score-confine-canary-young-${word}`, `/tmp/other-${word}`]
  try {
    for (const path of [old[0]!, old[1]!, young, other]) writeFileSync(path, 'made up')
    mkdirSync(join(old[2]!, 'writable'), { recursive: true })
    const hourAgo = new Date(Date.now() - 3_600_000)
    for (const path of [...old, other]) utimesSync(path, hourAgo, hourAgo)
    await probeConfinement({
      ...{ ...deps, network: false, find: bwrap },
      command: instead('exit 0'),
    })
    expect(old.filter((path) => existsSync(path))).toEqual([])
    expect([young, other].map((path) => existsSync(path))).toEqual([true, true])
  } finally {
    for (const path of [...old, young, other]) rmSync(path, { recursive: true, force: true })
  }
})

test('a home that can’t be written in fails the probe', async () => {
  const result = await probeConfinement({ ...deps, home: join(top, 'nowhere'), network: false })
  expect(result.passed).toBe(false)
})
