import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { APP as APP_UNIT } from '../../src/desks/box/desk-units.ts'
import { DESK_PROGRAMS } from '../../src/desks/box/start.ts'
import { findBwrap } from '../../src/runtimes/confine/find-bwrap.ts'
import { APPS_MAX } from '../../src/work-apps/keeper.ts'
import {
  FILE_MAX_BYTES,
  FREE_LEFT_BYTES,
  FREE_TO_START_BYTES,
  GREW,
} from '../../src/work-apps/disk-watch.ts'
import { AppFailed, AppWaits } from '../../src/work-apps/types.ts'
import { processesWith, realBox, VALUE } from './real-box.ts'

// LW-s2: an app in its real box: reached only through Score's line, without a network or anything of this computer, and nothing
// of it is left after its end, the end of Score or a start after a crash. Temporary folders; no package and no internet.

const found = findBwrap()
if (!found.ok) console.info(`real-app.test.ts: not run (${found.reason})`)

/** The app: it answers with what it finds when it is asked for it. */
const APP = `
import { createServer } from 'node:http'
import { existsSync, openSync, readFileSync, readdirSync, truncateSync, unlinkSync, writeFileSync } from 'node:fs'
import { connect } from 'node:net'
import { spawn } from 'node:child_process'
const tried = (work) => { try { return work() ?? 'done' } catch (error) { return error.code } }
const reach = (to) => new Promise((resolve) => {
  const line = connect(to)
  line.on('connect', () => { line.destroy(); resolve('reached') })
  line.on('error', (error) => resolve(error.code))
  setTimeout(() => { line.destroy(); resolve('late') }, 1000)
})
if (process.argv[2] === 'ends') { console.log('no table “orders” ' + process.env.VALUE); process.exit(3) }
spawn('sleep', ['7654322'], { detached: true, stdio: 'ignore' }).unref()
createServer(async (request, response) => {
  const url = new URL(request.url, 'http://x')
  const path = url.searchParams.get('path')
  const does = {
    '/': () => 'hello',
    '/look': () => ({ env: process.env, home: readdirSync(process.env.HOME), args: process.argv.slice(2) }),
    '/read': () => tried(() => readFileSync(path, 'utf8')),
    '/write': () => tried(() => writeFileSync(path, 'written')),
    '/hide': () => { writeFileSync('hidden', 'x'.repeat(8 << 20)); openSync('hidden'); unlinkSync('hidden'); return 'done' },
    '/truncate': () => { writeFileSync(process.env.HOME + '/large', ''); return tried(() => truncateSync(process.env.HOME + '/large', Number(path))) },
    '/reach': () => reach(JSON.parse(path)),
  }[url.pathname]
  response.end(JSON.stringify(await does()))
}).listen(process.env.PORT, 'localhost')
`

describe.runIf(found.ok)('the real box of an app', () => {
  let box: Awaited<ReturnType<typeof realBox>>
  beforeAll(async () => {
    box = await realBox()
    writeFileSync(join(box.copy, 'app.mjs'), APP)
    writeFileSync(join(box.project, '.env'), 'made-up canary')
  }, 60_000)
  afterAll(() => box.close())

  test('it runs from the copy with the person’s values, and reaches nothing else', async () => {
    const score = createServer((_, response) => response.end('x'))
    await new Promise<void>((resolve) => score.listen(0, '127.0.0.1', resolve))
    const { port } = score.address() as AddressInfo
    const app = await box.start()
    const look = (await box.get(app, '/look')) as { env: Record<string, string>; home: string[]; args: string[] } // prettier-ignore
    expect(look).toMatchObject({ args: ['one'], home: [], env: { VALUE, PORT: '4123' } })
    expect(Object.keys(look.env).sort()).toEqual(['BROWSER', 'HOME', 'LANG', 'PATH', 'PORT', 'PWD', 'TMPDIR', 'VALUE'].filter((name) => name !== 'PWD' || name in look.env)) // prettier-ignore
    expect(processesWith(VALUE)).toEqual([])
    expect(await box.get(app, '/write', join(box.copy, 'data.db'))).toBe('done')
    expect(readFileSync(join(box.copy, 'data.db'), 'utf8')).toBe('written')
    for (const path of [join(box.top, 'person', '.env'), join(box.top, 'score.db'), '/etc/shadow'])
      expect([path, await box.get(app, '/read', path)]).toEqual([path, expect.stringMatching(/^E[A-Z]+$/)]) // prettier-ignore
    for (const to of [
      { host: '127.0.0.1', port },
      { host: '192.0.2.1', port: 443 },
      { path: '/run/docker.sock' },
      { path: `${process.env['XDG_RUNTIME_DIR']}/bus` },
    ])
      expect([to, await box.get(app, '/reach', JSON.stringify(to))]).not.toEqual([to, 'reached'])
    expect(processesWith('sleep 7654322')).not.toEqual([])
    await app.end()
    expect(await app.way.connect()).toBeNull()
    await box.nothingLeft('sleep 7654322')
    await new Promise((resolve) => score.close(resolve))
  }, 60_000)

  test('one that ends at once says why, without the values; nothing stays', async () => {
    const failed = await box
      .start({ command: 'node app.mjs ends' })
      .catch((error: Error) => error.message)
    expect(failed).toBe('The app didn’t start. The app ended with 3.\nno table “orders” [redacted]')
    expect(await box.start({ command: 'no-such-program' }).catch((error: Error) => error.message)).toContain('Score couldn’t start it: ENOENT') // prettier-ignore
    await box.nothingLeft('sleep 7654322')
  }, 60_000)

  test('when the disk gets low it is ended there and then, though nobody asks; and none starts then', async () => {
    const app = await box.start()
    box.disk.left = FREE_LEFT_BYTES - 1
    // Nobody calls `end`: what Score says it stopped is gone.
    await box.nothingLeft('sleep 7654322')
    expect(app.gone()).toBe(
      'This computer has less than 8 GB of free space left, so Score stopped it.',
    )
    box.disk.left = FREE_TO_START_BYTES - 1
    await expect(box.start()).rejects.toThrow('The app may start when 10 GB are free')
    box.disk.left = Infinity
    await app.end()
    await box.nothingLeft('sleep 7654322')
  }, 60_000)

  // LW-s-9: a start waited up to five seconds for a line before it saw the end.
  test('Stop while something runs before the app ends it at once', async () => {
    const over = new AbortController()
    const prepare = [{ command: 'sleep 7654322', onlyNew: false }]
    const start = box.start({ prepare }, box.apps, over.signal).catch((error: Error) => error)
    await expect.poll(() => processesWith('sleep 7654322')).not.toEqual([])
    const from = performance.now()
    over.abort()
    expect(((await start) as Error).message).toBe('The app was stopped before it was there.')
    expect(performance.now() - from).toBeLessThan(2500)
    await box.nothingLeft('sleep 7654322')
  }, 60_000)

  test('a file that it deleted and holds open counts to what it writes', async () => {
    const real = box.disk.deleted
    // As if each byte were a thousand: nobody has to write 3 GB for this.
    box.disk.deleted = async (pid, folders) => 1000 * (await real(pid, folders))
    const app = await box.start()
    await box.get(app, '/hide')
    expect(readdirSync(box.copy)).not.toContain('hidden')
    await expect.poll(() => app.gone(), { timeout: 30_000 }).toBe(GREW)
    box.disk.deleted = real
    await app.end()
    await box.nothingLeft('sleep 7654322')
  }, 60_000)

  // LW-s-13: a project that makes PDFs couldn’t even fill its database.
  test.runIf(existsSync(DESK_PROGRAMS.browser))(
    'it has the Chrome of the system',
    async () => {
      const chrome = { command: '/usr/bin/google-chrome --version', onlyNew: false }
      await (await box.start({ prepare: [chrome] })).end()
      await box.nothingLeft('sleep 7654322')
    },
    60_000,
  )

  test('the kernel lets no file grow past the limit, and what the app keeps for itself is never on the disk', async () => {
    const app = await box.start()
    expect(await box.get(app, '/truncate', String(FILE_MAX_BYTES))).toBe('done')
    await box.get(app, '/truncate', String(FILE_MAX_BYTES + 1)).then(
      (answer) => expect(answer).not.toBe('done'),
      () => undefined,
    )
    expect(existsSync(join(box.copy, 'large'))).toBe(false)
    await app.end()
    await box.nothingLeft('sleep 7654322')
  }, 60_000)

  test('a start that fails before its box leaves no folder, no socket and no place taken', async () => {
    box.opens(() => {
      throw new Error('made-up fault of the seals')
    })
    for (let n = 0; n <= APPS_MAX; n += 1)
      await expect(box.start()).rejects.toThrow('made-up fault')
    await box.nothingLeft('sleep 7654322')
    box.opens(() => ({ VALUE }))
    await (await box.start()).end()
    await box.nothingLeft('sleep 7654322')
  }, 60_000)

  test('a server that starts after a crash ends what is left; closing ends the rest', async () => {
    await box.start()
    expect(processesWith('sleep 7654322')).not.toEqual([])
    // The first server is never told: it "crashed".
    const next = box.server()
    await next.cleanUp()
    await box.nothingLeft('sleep 7654322')
    await box.start({ command: 'node app.mjs two' }, next)
    await next.close()
    await box.nothingLeft('sleep 7654322')
    await expect(box.start({ command: 'node app.mjs three' }, next)).rejects.toThrow(
      'Score is closing.',
    )
  }, 60_000)
})

/** Takes all it can get, in a program further down. */
const EATS = `
const kept = []
if (process.argv[2] === 'child')
  for (;;) kept.push(Buffer.alloc(64 * 1024 ** 2, 1))
require('node:child_process').spawnSync(process.execPath, [__filename, 'child'])
process.exit(1)`
const hungry = [
  { command: 'node eats.cjs' },
  { prepare: [{ command: 'node eats.cjs', onlyNew: false }] },
]

describe.runIf(found.ok)('a box with little memory', () => {
  let box: Awaited<ReturnType<typeof realBox>>
  beforeAll(async () => {
    box = await realBox(undefined, { ...APP_UNIT, memoryGb: 1 })
    writeFileSync(join(box.copy, 'eats.cjs'), EATS)
  }, 60_000)
  afterAll(() => box.close())

  // LW-s-14: it only said “The app ended.”, for the system ends the whole box, also when a program further down wants too much.
  test.each(hungry)(
    'an app that needs more is told so: %o',
    async (how) => {
      const failed = await box.start(how).catch((error: unknown) => error)
      expect(failed).toBeInstanceOf(AppFailed)
      expect(String(failed)).toContain('needed more memory than an app may have')
      await box.nothingLeft('eats.cjs')
    },
    60_000,
  )

  test('LW-s-15: none starts without its share and 8 GB more; it is told how much there is', async () => {
    box.memory.left = 9 * 1024 ** 3 - 1
    expect(await box.apps.hasRoom(box.copy)).toBe(false)
    const waits = await box.start({ command: 'node eats.cjs' }).catch((error: unknown) => error)
    expect(waits).toBeInstanceOf(AppWaits)
    expect(waits).toMatchObject({
      note: 'Waits for memory: 8 GB are free, the app needs 9 GB',
      message: expect.stringContaining('This computer has 8 GB of free memory'),
    })
    await box.nothingLeft('eats.cjs')
    box.memory.left = 9 * 1024 ** 3
    expect(await box.apps.hasRoom(box.copy)).toBe(true)
    box.memory.left = Infinity
  })

  test('with too little disk space the goal waits as well, and the person is told how much there is', async () => {
    box.disk.left = 10 * 1024 ** 3 - 1
    expect(await box.apps.hasRoom(box.copy)).toBe(false)
    const waits = await box.start({ command: 'node eats.cjs' }).catch((error: unknown) => error)
    expect(waits).toBeInstanceOf(AppWaits)
    expect(waits).toMatchObject({
      note: 'Waits for disk space: 9 GB are free, the app needs 10 GB. Make room, then it goes on by itself',
      message: expect.stringContaining('This computer has 9 GB of free disk space'),
    })
    box.disk.left = 10 * 1024 ** 3
    expect(await box.apps.hasRoom(box.copy)).toBe(true)
    box.disk.left = Infinity
  })
})

describe.runIf(found.ok)('apps with little memory together', () => {
  let box: Awaited<ReturnType<typeof realBox>>
  beforeAll(async () => {
    // A slice of the tests: that of Score itself stays as it is.
    const shared = { slice: 'scoretest.slice', memoryGb: () => 1, endsEarly: 900 }
    box = await realBox(undefined, { ...APP_UNIT, memoryGb: 4, shared })
    writeFileSync(join(box.copy, 'eats.cjs'), EATS)
  }, 60_000)
  afterAll(() => box.close())

  test.each(hungry)(
    'LW-s-15: the common limit holds, and the app that ends for it isn’t at fault: %o',
    async (how) => {
      const waits = await box.start(how).catch((error: unknown) => error)
      expect(waits).toBeInstanceOf(AppWaits)
      expect(String(waits)).toContain('more memory together than there is')
      await box.nothingLeft('eats.cjs')
    },
    60_000,
  )
})
