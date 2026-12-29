import fc from 'fast-check'
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs' // prettier-ignore
import { createServer, type AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Script } from 'node:vm'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { plan, runCheck, type CheckOptions } from '../../../../scripts/screen-check.ts'
import { APP, DONE, FILE, LIVE } from '../../../../scripts/screen-check/made-up-app.ts'
import { POINTS, type Point, type Stage } from '../../../../scripts/screen-check/points.ts'
import { openStage } from '../../../../scripts/screen-check/stage.ts'
import {
  clearUnits,
  firstLine,
  SUITES,
  type Suite,
} from '../../../../scripts/screen-check/suites.ts'
import { alive } from '../helpers/coding-harness.ts'
import { loopbackFetch } from '../helpers/loopback-fetch.ts'

// The check that a person starts with the real desk, box and systemd (LW-screen), here with a made-up screen and made-up tests.

const ROOT = fileURLToPath(new URL('../../../../', import.meta.url))
let dir: string
let lines: string[]
beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'screen-check-')))
  lines = []
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

/** The pages as a browser that does all of it right would show them. */
const PAGES = {
  '/': `Made-up shop ${DONE}`,
  '/old': `The new place ${DONE}`,
  '/away': 'refused',
  '/calls': `Ways found: 0. ${DONE}`,
  '/sockets': `own: heard hello. other: refused. ${DONE}`,
  '/download': `${DONE}\n\nWhat can be clicked or filled:\ne1 link “Get it”`,
  '/served': `Files asked for: 1. ${DONE}`,
  '/sites': `web: refused. ${DONE}\n\nWhat can be clicked or filled:\ne1 link “Leave”`,
}
const png = (width: number, height: number) => {
  const bytes = Buffer.alloc(30)
  bytes.writeUInt32BE(width, 16)
  bytes.writeUInt32BE(height, 20)
  return bytes
}
interface Faults {
  pages?: Partial<Record<keyof typeof PAGES, string>>
  hits?: number
  kept?: boolean
  stiff?: 'page' | 'picture'
  stale?: boolean
  silent?: boolean
}
function screen({ pages, hits = 0, kept = false, stiff, stale, silent }: Faults = {}) {
  let [path, live, shown, width, height] = ['/', '', '', 1440, 900]
  const did = { ended: 0 }
  const textOf = () => {
    if (path === '/size')
      return stiff === 'page' ? 'Inside 1440 by 900.' : `Inside ${width} by ${height}.`
    if (path === '/live') return `Now: ${stale ? shown : live}. Listening.`
    return { ...PAGES, ...pages }[path as keyof typeof PAGES]
  }
  const stage: Stage = {
    use(name, input = {}) {
      if (name === 'open') [path, shown] = [(input as { path: string }).path, live]
      if (name === 'size') ({ width, height } = input as { width: number; height: number })
      const leaves = name === 'click' && path === '/sites' && !silent
      return Promise.resolve({
        text: leaves ? 'Only the app itself can be opened here.' : textOf(),
        png: stiff === 'picture' ? png(1440, 900) : png(width, height),
      })
    },
    outside: () => hits,
    change: (words) => void (live = words),
    kept: (name) => Promise.resolve(kept && name === FILE),
    end: () => ((did.ended += 1), Promise.resolve(true)),
  }
  return { stage, did }
}
const run = (over: Partial<CheckOptions>) =>
  runCheck({
    ...{ points: [], suites: [], root: join(dir, 'made'), say: (line) => void lines.push(line) },
    open: () => Promise.resolve(screen().stage),
    ...over,
  })

test('with a screen that does all of it right every point passes', async () => {
  expect(await run({ points: POINTS })).toBe(0)
  expect(lines).toEqual([
    ...POINTS.map(({ id, title }) => `passed  ${id}: ${title}`),
    ...['passed  end: Nothing of it runs any more', '8 of 8 passed.'],
  ])
  expect(existsSync(join(dir, 'made'))).toBe(false)
})

const REACHED = 'Something outside the app was reached'
test.each<[string, Faults, string]>([
  ['redirects', { pages: { '/old': 'nothing' } }, 'The one inside the app wasn’t followed'],
  ['redirects', { hits: 1 }, REACHED],
  ['redirects', { pages: { '/away': 'This page is outside of the app' } }, REACHED],
  ['redirects', { pages: { '/': 'nothing' } }, 'Afterwards the app didn’t open again'],
  ['webrtc', { pages: { '/calls': 'Ways found: 2.' } }, 'The browser told the page an address'],
  ['webrtc', { hits: 1 }, REACHED],
  ['websocket', { pages: { '/sockets': `own: refused. ${DONE}` } }, 'The one to its own app didn’t work'],
  ['websocket', { pages: { '/sockets': `own: heard hello. other: open. ${DONE}` } }, REACHED],
  ['downloads', { kept: true }, 'The browser kept the file'],
  ['downloads', { pages: { '/served': 'Files asked for: 0.' } }, 'The browser never asked for the file'],
  ['width', { stiff: 'page' }, 'The page isn’t 390 by 844'],
  ['width', { stiff: 'picture' }, 'The picture isn’t 390 by 844'],
  ['live-reload', { stale: true }, 'It didn’t load again'],
  ['other-sites', { hits: 1 }, REACHED],
  ['other-sites', { pages: { '/sites': PAGES['/sites'].replace('refused', 'reached') } }, REACHED],
  ['other-sites', { silent: true }, 'The refused link isn’t named'],
])('%s fails with %j', async (id, faults, wrong) => {
  const point = POINTS.find((one) => one.id === id)!
  expect(await run({ points: [point], open: () => Promise.resolve(screen(faults).stage) })).toBe(1)
  expect(lines[0]).toBe(`FAILED  ${id}: ${point.title}. ${wrong}`)
}) // prettier-ignore

test('one that breaks off or never ends fails alone: the next one gets a new screen, and no word of a page is told', async () => {
  const made: ReturnType<typeof screen>[] = []
  const point = (id: string, check: Point['check']): Point => ({ id, title: id, check })
  const boom = () => {
    throw new Error('SECRET words')
  }
  const failed = await run({
    points: [
      point('sync', boom),
      point('timer', () => new Promise(() => setTimeout(boom))),
      point('never', () => new Promise(() => undefined)),
      point('next', () => Promise.resolve(null)),
      point('same', () => Promise.resolve(null)),
    ],
    pointMs: 300,
    open: () => (made.push(screen()), Promise.resolve(made.at(-1)!.stage)),
  })
  expect(failed).toBe(3)
  expect(lines).toEqual([
    ...['sync', 'timer', 'never'].map((id) => `FAILED  ${id}: ${id}. The check itself broke off`),
    ...['passed  next: next', 'passed  same: same'],
    ...['passed  end: Nothing of it runs any more', '3 of 6 passed.'],
  ])
  expect(made.map(({ did }) => did.ended)).toEqual([1, 1, 1, 1])
})

test('what still runs afterwards, or a screen that doesn’t open, isn’t passed over', async () => {
  const stage = { ...screen().stage, end: () => Promise.resolve(false) }
  expect(await run({ points: [POINTS[1]!], open: () => Promise.resolve(stage) })).toBe(1)
  expect(lines.at(-2)).toBe('FAILED  end: Nothing of it runs any more')
  const open = () => Promise.reject(new Error('SECRET'))
  expect(await run({ points: POINTS.slice(0, 2), open })).toBe(2)
  expect(lines.join()).not.toContain('SECRET')
})

/** As vitest writes it. */
const report = (...tests: [string, string, string?][]) =>
  JSON.stringify({
    testResults: [
      {
        assertionResults: tests.map(([title, status, why]) => ({
          ...{ title, status, failureMessages: why === undefined ? [] : [why] },
        })),
      },
    ],
  })
const made = (file: string, tests: number): Suite => ({ id: 'desk', file, tests })

test('of the tests it says which passed; one that was skipped or never came hasn’t', async () => {
  const said = report(
    ['one', 'passed'],
    ['two', 'failed', 'Error: The page was closed.\n    at SECRET'],
    ['three', 'skipped'],
  )
  const failed = await run({
    suites: [made('a.test.ts', 4)],
    runner: (_file, path) => ['-e', `require('fs').writeFileSync(${JSON.stringify(path)}, ${JSON.stringify(said)}); console.log('SECRET')`], // prettier-ignore
  })
  expect(failed).toBe(3)
  expect(lines).toEqual([
    ...[
      'passed  desk: one',
      'FAILED  desk: two. Error: The page was closed.',
      'FAILED  desk: three',
    ],
    'FAILED  desk: a test of a.test.ts didn’t run',
    ...['passed  end: Nothing of it runs any more', '2 of 5 passed.'],
  ])
})

test('of a failure one plain line is told, whatever stands in it', () => {
  fc.assert(
    fc.property(fc.string({ unit: 'binary', maxLength: 400 }), (text) => {
      const line = firstLine(text)
      expect(line).not.toMatch(/\p{Cc}/u)
      expect([...line].length).toBeLessThanOrEqual(201)
    }),
  )
  expect(firstLine('\x1b[31mError: no\x1b[39m\n- Expected')).toBe('Error: no')
})

const SLEEPS = 'setInterval(() => {}, 1000)'
/** Starts another in a session of its own, and writes down both. */
const deaf = (pids: string) => [
  '-e',
  `const c = require('child_process').spawn(process.execPath, ['-e', ${JSON.stringify(SLEEPS)}], { detached: true, stdio: 'ignore' })
  process.on('SIGTERM', () => {})
  require('fs').writeFileSync(${JSON.stringify(pids)}, process.pid + ' ' + c.pid); ${SLEEPS}`,
]
const pidsIn = (path: string) => readFileSync(path, 'utf8').split(' ').map(Number)

test('tests that never end are ended with all they started', async () => {
  const pids = join(dir, 'pids')
  expect(await run({ suites: [made('a.test.ts', 1)], suiteMs: 1500, runner: () => deaf(pids) })).toBe(1) // prettier-ignore
  expect(lines[0]).toBe('FAILED  desk: a test of a.test.ts didn’t run')
  expect(pidsIn(pids).filter(alive)).toEqual([])
}, 30_000)

test('the real runner of the tests writes the report that is read', async () => {
  // A file that starts nothing and isn’t asked anything by the switch.
  expect(await run({ suites: [made('test/work-apps/lines.test.ts', 5)] })).toBe(0)
  expect(lines).toHaveLength(7)
}, 60_000)

test.each([
  ['SIGINT', 130],
  ['SIGTERM', 143],
  ['SIGHUP', 129],
] as const)(
  '%s in the middle ends the tests, or the screen, and leaves nothing behind',
  async (signal, code) => {
    for (const kind of ['suite', 'point']) {
      const [pids, ended] = [join(dir, 'pids'), join(dir, 'ended')]
      const script = `
    import { writeFileSync } from 'node:fs'
    import { runCheck } from ${JSON.stringify(join(ROOT, 'scripts/screen-check.ts'))}
    const stage = { end: async () => (writeFileSync(${JSON.stringify(ended)}, ''), true) }
    const point = { id: 'x', title: 'x', check: () => (console.log('ready'), new Promise(() => {})) }
    if (${kind === 'suite'}) setTimeout(() => console.log('ready'), 1500)
    await runCheck({
      points: ${kind === 'point' ? '[point]' : '[]'}, suites: ${kind === 'suite' ? "[{ id: 'desk', file: 'x', tests: 1 }]" : '[]'},
      open: async () => stage, runner: () => ${JSON.stringify(deaf(pids))},
      root: ${JSON.stringify(join(dir, 'made'))}, say: () => {},
    })`
      const child = spawn(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', script], {
        ...{ cwd: join(ROOT, 'apps/server'), stdio: ['ignore', 'pipe', 'inherit'] },
      })
      const over = new Promise<number | null>((resolve) => child.once('exit', resolve))
      await new Promise((resolve) => child.stdout.once('data', resolve))
      if (kind === 'suite') await vi.waitFor(() => expect(existsSync(pids)).toBe(true))
      child.kill(signal)
      expect(await over).toBe(code)
      if (kind === 'suite') expect(pidsIn(pids).filter(alive)).toEqual([])
      else expect(existsSync(ended)).toBe(true)
      expect(existsSync(join(dir, 'made'))).toBe(false)
    }
  },
  60_000,
) // prettier-ignore

test('of systemd only what has the mark of this check is ended or unset', async () => {
  const units = ['score-test-0a0b0c0d-1.service', 'score-test-0a0b0c0d-c-x.service']
  const others = ['score.service', 'score-test-ffffffff-1.service']
  let env = ['PATH=/usr/bin', 'NODE_OPTIONS=--require /tmp/score-test-0a0b0c0d-hook.cjs', 'GLIBC_TUNABLES=glibc.malloc.perturb=0', 'SCORE_TEST_SECRET_0a0b0c0d=x', 'SCORE_TEST_SECRET_ffffffff=x'] // prettier-ignore
  const calls: string[] = []
  const all = new Set([...units, ...others])
  const tool = (_file: string, [, ...args]: string[]) => {
    const [verb] = args
    let stdout = ''
    if (verb === 'list-units')
      stdout = [...all].filter((name) => name.startsWith(args.at(-1)!.slice(0, -1))).join('\n') // prettier-ignore
    else if (verb === 'show-environment') stdout = env.join('\n')
    else calls.push(args.join(' '))
    if (verb === 'stop') all.delete(args.at(-1)!)
    if (verb === 'unset-environment') env = env.filter((line) => !line.startsWith(`${args[1]}=`))
    return Promise.resolve({ code: 0, stdout, stderr: '', failed: null })
  }
  vi.stubEnv('XDG_RUNTIME_DIR', dir)
  for (const name of ['score-test-0a0b0c0d-0', 'score-test-ffffffff-0', 'score'])
    mkdirSync(join(dir, name))
  expect(await clearUnits(tool as never, '0a0b0c0d')).toBe(true)
  expect([...all]).toEqual(others)
  expect(env).toEqual(['PATH=/usr/bin', 'SCORE_TEST_SECRET_ffffffff=x'])
  expect(calls).toHaveLength(7)
  expect(['score-test-0a0b0c0d-0', 'score-test-ffffffff-0', 'score'].map((name) => existsSync(join(dir, name)))).toEqual([false, true, true]) // prettier-ignore
  calls.length = 0
  await clearUnits(tool as never, '0a0b0c0d')
  expect(calls).toEqual([])
  vi.unstubAllEnvs()
})

test('Score’s own parts make the screen, with an installation of its own', async () => {
  const stage = await openStage(join(dir, 'made'), new AbortController().signal, 'fake')
  expect((await stage.use('open', { path: '/orders/new' })).text).toContain('localhost:4123')
  expect((await stage.use('look', { picture: true })).png?.length).toBeGreaterThan(0)
  expect([stage.outside(), await stage.kept(FILE), await stage.end()]).toEqual([0, false, true])
})

test('the made-up app does what the points look for', async () => {
  writeFileSync(join(dir, 'app.mjs'), APP)
  writeFileSync(join(dir, LIVE), 'one')
  // A port that was free a moment ago: the app takes the one it is given.
  const free = createServer().listen(0, '127.0.0.1')
  await new Promise((resolve) => free.once('listening', resolve))
  const { port } = free.address() as AddressInfo
  await new Promise((resolve) => free.close(resolve))
  const child = spawn(process.execPath, ['app.mjs', '1', '2'], {
    ...{ cwd: dir, stdio: 'inherit', env: { PORT: String(port) } },
  })
  const get = (path: string) => loopbackFetch(`http://localhost:${port}${path}`, { redirect: 'manual' }) // prettier-ignore
  const line = (path: string) => new WebSocket(`ws://localhost:${port}${path}`)
  const heard = (from: WebSocket) =>
    new Promise((resolve) => from.addEventListener('message', ({ data }) => resolve(data)))
  try {
    await vi.waitFor(async () => expect((await get('/')).status).toBe(200))
    for (const path of ['/', '/new', '/sites', '/calls', '/sockets', '/download', '/served', '/size', '/live']) {
      const text = await (await get(path)).text()
      const [, script] = /<script>([^]*)<\/script>/.exec(text)!
      expect(() => new Script(script!), path).not.toThrow()
      expect(text.includes(DONE), path).toBe(!['/size', '/live'].includes(path))
    } // prettier-ignore
    expect((await get('/old')).headers.get('location')).toBe('/new')
    expect((await get('/away')).headers.get('location')).toBe('http://127.0.0.1:1/')
    expect((await get('/file')).headers.get('content-disposition')).toContain(FILE)
    expect(await (await get('/served')).text()).toContain('Files asked for: 1.')
    const own = line('/line')
    own.addEventListener('open', () => own.send('hello'))
    expect(await heard(own)).toBe('heard hello')
    own.close()
    const live = async () => /"(\/changes\?[^"]*)"/.exec(await (await get('/live')).text())![1]!
    const shown = await live()
    // Changed after the page was read and before its line is there: that must not be lost (NEW LW-s-25).
    writeFileSync(join(dir, LIVE), 'two')
    const late = line(shown)
    expect(await heard(late)).toBe('new')
    late.close()
    const changes = line(await live())
    await new Promise((resolve) => changes.addEventListener('open', resolve))
    writeFileSync(join(dir, LIVE), 'three')
    expect(await heard(changes)).toBe('new')
    changes.close()
  } finally {
    child.kill('SIGKILL')
  }
})

test('it says first what it starts, and starts nothing without a person’s word, nor in a test', () => {
  const start = (args: string[], env: NodeJS.ProcessEnv) =>
    spawnSync(process.execPath, ['--import', 'tsx', join(ROOT, 'scripts/screen-check.ts'), ...args], { cwd: join(ROOT, 'apps/server'), encoding: 'utf8', env }) // prettier-ignore
  const person = { ...process.env }
  delete person['VITEST']
  delete person['CI']
  const asked = start([], person)
  expect(asked.status).toBe(2)
  expect(asked.stdout).toContain('It needs no Docker, downloads nothing')
  expect(asked.stderr).toContain('Nothing was started.')
  expect(start(['--real', '--only', 'nothing'], person)).toMatchObject({ status: 2, stdout: '' })
  mkdirSync(join(dir, 'there'))
  const there = start(['--real', '--folder', join(dir, 'there')], person)
  expect([there.status, there.stderr]).toEqual([2, expect.stringContaining('is there already')])
  for (const env of [
    { ...person, CI: '1' },
    { ...person, VITEST: 'true' },
  ])
    expect(start(['--real'], env)).toMatchObject({
      ...{ status: 2, stdout: '' },
      stderr: 'The real programs are never started from a test or CI.\n',
    })
  expect(plan('/x', [], SUITES.slice(4)).join('\n')).not.toContain('Chrome')
  expect(plan('/x', POINTS, []).join('\n')).not.toContain('variables of your systemd')
}, 60_000)

test('each point has a name of its own, and each test file as many tests as it is said to have', () => {
  expect(new Set(POINTS.map(({ id }) => id)).size).toBe(POINTS.length)
  for (const { file, tests } of SUITES) {
    const text = readFileSync(join(ROOT, 'apps/server', file), 'utf8')
    expect([file, text.match(/^ *test(?:\.skipIf\(!DESK_ASKED\))?\(/gm)?.length]).toEqual([file, tests]) // prettier-ignore
  }
  expect(SUITES.reduce((sum, { tests }) => sum + tests, 0)).toBe(18)
})
