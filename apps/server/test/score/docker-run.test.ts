import fc from 'fast-check'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { redactKeys } from '../../src/redact-keys.ts'
import {
  createDockerSandbox,
  type DockerDeps,
} from '../../src/runtimes/score/sandbox/docker-run.ts'
import type { SandboxRequest } from '../../src/runtimes/score/tools/sandbox.ts'
import { toolText } from '../../src/runtimes/score/tools/tool-text.ts'
import { MadeUpClock, MadeUpDocker, MadeUpRows, serverOn, shell } from './docker-made-up.ts'
import { madeUpKey } from './files-helpers.ts'

// One command, one container: what it answers, and that nothing runs when something is missing (13 #12).

const MB = 1024 * 1024
let clock: MadeUpClock
let docker: MadeUpDocker
let rows: MadeUpRows
beforeEach(() => {
  clock = new MadeUpClock()
  docker = new MadeUpDocker(clock)
  rows = new MadeUpRows(docker)
})
afterEach(() => vi.unstubAllEnvs())

const make = (change: Partial<DockerDeps> = {}) =>
  createDockerSandbox(serverOn(docker, rows, change).deps)
const run = (request: SandboxRequest, change: Partial<DockerDeps> = {}) =>
  clock.until(make(change).run(request))
/** Whether both streams are exactly `text`. `toEqual` looks at a megabyte byte by byte, for seconds. */
const bothAre = (end: Awaited<ReturnType<typeof run>>, text: Buffer) =>
  'out' in end && { ...end, out: end.out.equals(text), err: end.err.equals(text) }
const nothingLeft = () => {
  expect(docker.containers.size).toBe(0)
  expect(rows.open()).toEqual([])
}

test('a command runs, its output and code come back, and the container is removed', async () => {
  docker.program = () => ({
    ms: 5,
    code: 3,
    output: [
      ['out', Buffer.from('one\n')],
      ['err', Buffer.from('two\n')],
    ],
  })
  const end = await run(shell('--privileged; ls'))
  expect(end).toEqual({
    kind: 'exited',
    code: 3,
    out: Buffer.from('one\n'),
    err: Buffer.from('two\n'),
    cut: false,
  })
  const created = docker.calls.find((call) => call.args[0] === 'create')!
  expect(created.args.slice(-2)).toEqual(['-c', '--privileged; ls'])
  expect([...rows.rows.values()]).toMatchObject([{ runId: 'run', agentId: 'builder', gone: true }])
  nothingLeft()
})

test('a file request goes in on standard input, whole', async () => {
  let input: Buffer = Buffer.alloc(0)
  docker.program = (container) => ((input = container.stdin), { ms: 1, code: 0, output: [] })
  const text = 'x'.repeat(256 * 1024)
  const request = { op: 'write', path: 'a.txt', text, expect: null } as const
  await run(shell('', { program: { kind: 'files', request } }))
  expect(JSON.parse(input.toString())).toEqual(request)
  expect(docker.calls.some((call) => call.args.join(' ').includes('xxxx'))).toBe(false)
})

test('at most 1 MB of each stream is kept', async () => {
  const full = Buffer.alloc(MB, 'a')
  docker.program = () => ({
    ms: 1,
    code: 0,
    output: [
      ['out', full],
      ['err', full],
    ],
  })
  expect(bothAre(await run(shell('a')), full)).toEqual({
    ...{ kind: 'exited', code: 0, cut: false },
    ...{ out: true, err: true },
  })
  const more = [Buffer.alloc(MB - 1, 'a'), Buffer.from('ab'), Buffer.from('c')]
  docker.program = () => ({
    ms: 1,
    code: 0,
    output: more.flatMap((chunk): ['out' | 'err', Buffer][] => [
      ['out', chunk],
      ['err', chunk],
    ]),
  })
  expect(bothAre(await run(shell('b')), full)).toEqual({
    ...{ kind: 'exited', code: 0, cut: true },
    ...{ out: true, err: true },
  })
  docker.program = () => ({ ms: 1, code: 0, output: [] })
  expect(await run(shell('c'))).toMatchObject({ out: Buffer.alloc(0), err: Buffer.alloc(0) })
})

test('the time limit ends it, and what it printed until then is kept', async () => {
  docker.program = () => ({ ms: Infinity, code: 0, output: [['out', Buffer.from('begun')]] })
  const end = await run(shell('sleep 1d', { timeoutMs: 1000 }))
  expect(end).toEqual({
    kind: 'timeout',
    out: Buffer.from('begun'),
    err: Buffer.alloc(0),
    cut: true,
  })
  nothingLeft()
  // Never longer than the longest limit, whatever was asked.
  const before = clock.time
  expect((await run(shell('sleep 1d', { timeoutMs: Infinity }))).kind).toBe('timeout')
  expect(clock.time - before).toBeLessThan(601_000)
})

test.each<[string, Partial<DockerDeps>, Partial<SandboxRequest>]>([
  ['no docker', { find: () => null }, {}],
  ['no image', { image: () => null }, {}],
  ['a docker on another computer', { dockerHost: 'tcp://build.example:2376' }, {}],
  ['a docker over ssh', { dockerHost: 'ssh://build.example' }, {}],
  ['a refused folder', { checkRoot: () => Promise.reject(new Error('no')) }, {}],
  ['a folder that is another one now', { checkRoot: () => Promise.resolve('/work/other') }, {}],
  ['Score as root', { user: { uid: 0, gid: 0 } }, {}],
  ['a clean-up that isn’t done', { leftoversListed: () => false }, {}],
  [
    'a program that can’t start',
    {
      start: () => {
        throw new Error('E2BIG')
      },
    },
    {},
  ],
  ['the local place', {}, { place: { sandbox: 'local', network: false, folder: '/work/example' } }],
  ['a NUL in the command', {}, { program: { kind: 'shell', command: 'a\0b' } }],
])('with %s nothing runs', async (_, change, request) => {
  expect(await run(shell('ls', request), change)).toEqual({ kind: 'unavailable' })
  expect(docker.started).toEqual([])
  expect(docker.calls.filter((call) => call.args[0] === 'create')).toEqual([])
})

test('a row that can’t be written, or a run nobody can read, starts nothing', async () => {
  const { deps } = serverOn(docker, rows)
  const fails = () => {
    throw new Error('disk')
  }
  const store = { ...deps.store, made: fails }
  expect(await run(shell('ls'), { store })).toEqual({ kind: 'unavailable' })
  expect(await run(shell('ls'), { runIsOpen: fails })).toEqual({ kind: 'unavailable' })
  expect(docker.started).toEqual([])
  nothingLeft()
})

test('an ended run or a Stop before the start starts nothing', async () => {
  const ended = await run(shell('ls'), { runIsOpen: () => false })
  const aborted = await run(shell('ls', { signal: AbortSignal.abort() }))
  for (const end of [ended, aborted])
    expect(end).toEqual({ kind: 'stopped', out: Buffer.alloc(0), err: Buffer.alloc(0), cut: true })
  expect(docker.started).toEqual([])
  nothingLeft()
})

test('`unavailable` is said only when Docker says that it never started', async () => {
  // Refused, and the container was never started.
  docker.mode = (verb) => (verb === 'start' ? 'error' : 'ok')
  expect(await run(shell('ls'))).toEqual({ kind: 'unavailable' })
  // The program prints Docker's own words and ends as Docker would.
  docker.mode = () => 'ok'
  for (const code of [1, 125]) {
    const err = Buffer.from('Error response from daemon: No such container\n')
    docker.program = () => ({ ms: 1, code, output: [['err', err]] })
    expect(await run(shell('ls'))).toMatchObject({ kind: 'exited', code, err })
  }
  // The connection breaks while the program runs, with and without an answer about its state.
  docker.program = () => ({ ms: Infinity, code: 0, output: [] })
  docker.mode = (verb) => (verb === 'start' ? 'lost' : 'ok')
  expect(await run(shell('ls'))).toMatchObject({ kind: 'stopped' })
  docker.mode = (verb) => (verb === 'start' ? 'lost' : verb === 'container' ? 'hang' : 'ok')
  expect(await run(shell('ls'))).toMatchObject({ kind: 'stopped' })
  nothingLeft()
  // Somebody else removed it before the start.
  docker.mode = () => 'ok'
  const { deps } = serverOn(docker, rows)
  const store: DockerDeps['store'] = {
    ...deps.store,
    made: (row) => (deps.store.made(row), docker.containers.clear()),
  }
  expect(await run(shell('ls'), { store })).toEqual({ kind: 'unavailable' })
})

test('Stop is `stopped` only when Docker says it is gone, and goes on trying', async () => {
  docker.program = () => ({ ms: Infinity, code: 0, output: [] })
  docker.mode = (verb) => (verb === 'rm' ? 'error' : 'ok')
  const sandbox = make()
  const running = sandbox.run(shell('sleep 1d'))
  const other = sandbox.run(shell('sleep 1d', { runId: 'other' }))
  await clock.pass(100)
  expect(docker.started).toHaveLength(2)
  expect(await clock.until(sandbox.stop('run'))).toBe('unconfirmed')
  expect((await running).kind).toBe('stopped')
  expect(rows.open()).toHaveLength(2)
  docker.mode = () => 'ok'
  await clock.pass(60_000)
  expect(rows.open().map((row) => row.runId)).toEqual(['other'])
  expect(await clock.until(sandbox.stop('run'))).toBe('stopped')
  expect(await clock.until(sandbox.stop('other'))).toBe('stopped')
  expect((await other).kind).toBe('stopped')
  nothingLeft()
})

test('the tries to remove come after 1, 5 and 30 seconds, then every minute', async () => {
  const at: number[] = []
  docker.mode = (verb) => (verb === 'rm' ? (at.push(clock.time), 'error') : 'ok')
  docker.latency = () => 0
  await run(shell('ls'))
  await clock.pass(160_000)
  expect(at.map((time) => time - at[0]!)).toEqual([0, 1000, 6000, 36_000, 96_000, 156_000])
})

test('a container that Docker makes after Score stopped waiting is removed by its name (R3-4g)', async () => {
  docker.latency = (verb) => (verb === 'create' ? 45_000 : 1)
  expect(await run(shell('ls'))).toEqual({ kind: 'unavailable' })
  expect(docker.containers.size).toBe(0)
  await clock.pass(15_100)
  expect(docker.containers.size).toBe(1)
  await clock.pass(60_000)
  nothingLeft()
  expect(docker.started).toEqual([])
  // One that never comes isn't looked for without end.
  docker.mode = (verb) => (verb === 'create' ? 'error' : 'ok')
  await run(shell('ls'))
  await clock.pass(3_600_000)
  const calls = docker.calls.length
  await clock.pass(3_600_000)
  expect(docker.calls).toHaveLength(calls)
})

test('half a key at the end of output that was ended is gone, wherever it was split', async () => {
  const key = madeUpKey('Q7w')
  await fc.assert(
    fc.asyncProperty(
      fc.integer({ min: 5, max: 39 }),
      fc.constantFrom('timeout' as const, 'stopped' as const),
      async (size, kind) => {
        const out = Buffer.from('word '.repeat(200) + key.slice(0, size))
        docker.program = () => ({ ms: Infinity, code: 0, output: [['out', out]] })
        const sandbox = make()
        const running = sandbox.run(shell('env', { timeoutMs: 1000 }))
        await clock.pass(500)
        if (kind === 'stopped') await clock.until(sandbox.stop('run'))
        const end = await clock.until(running)
        if (end.kind !== kind) throw new Error(`It ended as ${end.kind}`)
        expect(toolText(end.out, redactKeys, end)).not.toContain(key.slice(0, 5))
      },
    ),
    { numRuns: 20 },
  )
})

test('docker is told nothing of the server’s environment', async () => {
  vi.stubEnv('HTTPS_PROXY', 'http://user:made-up-password@proxy.example')
  vi.stubEnv('SCORE_HOME', '/work/score')
  vi.stubEnv('EXAMPLE_API_KEY', 'made-up-key')
  vi.stubEnv('DOCKER_HOST', 'tcp://build.example:2376')
  await run(shell('ls'))
  await run(shell('ls'), { dockerHost: 'unix:///run/user/1000/docker.sock' })
  const fixed = { PATH: '/usr/bin:/bin', HOME: '/work/empty', DOCKER_CONFIG: '/work/empty' }
  const environments = docker.calls.map((call) => call.env)
  expect(environments.slice(0, 3)).toEqual([fixed, fixed, fixed])
  for (const env of environments.slice(3))
    expect(env).toEqual({ ...fixed, DOCKER_HOST: 'unix:///run/user/1000/docker.sock' })
})

test('.git/hooks is covered when it is a real folder, never when it is a link', async () => {
  const folder = realpathSync(mkdtempSync(join(tmpdir(), 'score-hooks-')))
  const place = { sandbox: 'docker' as const, network: false, folder }
  const mounts = async () => {
    docker.calls.length = 0
    await run(shell('ls', { place }))
    const { args } = docker.calls[0]!
    // One folder of this computer, whatever the workspace holds.
    expect(args.filter((arg) => arg === '--mount' || arg.startsWith('type='))).toEqual([
      '--mount',
      `type=bind,src=${folder},dst=/workspace`,
    ])
    return args.filter((arg) => arg === '/workspace/.git/hooks:ro').length
  }
  try {
    expect(await mounts()).toBe(0)
    mkdirSync(join(folder, '.git'))
    symlinkSync('/etc', join(folder, '.git', 'hooks'))
    expect(await mounts()).toBe(0)
    rmSync(join(folder, '.git', 'hooks'))
    mkdirSync(join(folder, '.git', 'hooks'))
    expect(await mounts()).toBe(1)
    rmSync(join(folder, '.git'), { recursive: true })
    symlinkSync('/etc', join(folder, '.git'))
    expect(await mounts()).toBe(0)
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
})

test('a hooks folder swapped for a link after Score looked is never given to Docker (R3-4d)', async () => {
  const folder = realpathSync(mkdtempSync(join(tmpdir(), 'score-hooks-')))
  const hooks = join(folder, '.git', 'hooks')
  mkdirSync(hooks, { recursive: true })
  let shown: string[] = []
  // What another program with the same workspace could do. Docker follows the links of a source when it starts the container.
  docker.onStart = (id) => {
    const { args } = docker.containers.get(id)!
    shown = args
      .flatMap((arg) => /src=([^,]+)/.exec(arg)?.[1] ?? [])
      .map((path) => realpathSync(path))
  }
  const { deps } = serverOn(docker, rows)
  const made: DockerDeps['store']['made'] = (row) => {
    deps.store.made(row)
    rmSync(hooks, { recursive: true })
    symlinkSync('/etc', hooks)
  }
  try {
    const place = { sandbox: 'docker' as const, network: false, folder }
    await run(shell('ls', { place }), { store: { ...deps.store, made } })
    expect(realpathSync(hooks)).toBe('/etc')
    expect(shown).toEqual([folder])
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
})
