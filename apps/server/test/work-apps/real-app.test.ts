import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs' // prettier-ignore
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Duplex } from 'node:stream'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { loadConfig } from '../../src/config.ts'
import { migrate, openDatabase, type ScoreDb } from '../../src/db/index.ts'
import { findBwrap } from '../../src/runtimes/confine/find-bwrap.ts'
import { liveApps } from '../../src/start-server-work-screens.ts'
import type { WorkApps } from '../../src/work-apps/types.ts'
import { migrationDir } from '../db-helpers.ts'
import { realClock } from '../score/engine-helpers.ts'

// LW-s2: an app in its real box: reached only through Score's line, without a network or anything of this computer, and nothing
// of it is left after its end, the end of Score or a start after a crash. Temporary folders; no package and no internet.

const found = findBwrap()
if (!found.ok) console.info(`real-app.test.ts: not run (${found.reason})`)
const never = new AbortController().signal
const VALUE = 'made-up value of an app'

/** The app: it answers with what it finds when it is asked for it. */
const APP = `
import { createServer } from 'node:http'
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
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
    '/reach': () => reach(JSON.parse(path)),
  }[url.pathname]
  response.end(JSON.stringify(await does()))
}).listen(process.env.PORT, 'localhost')
`
const processesWith = (words: string): string[] =>
  readdirSync('/proc').filter((pid) => {
    if (!/^\d+$/.test(pid)) return false
    try {
      return readFileSync(`/proc/${pid}/cmdline`, 'utf8').replaceAll('\0', ' ').includes(words)
    } catch {
      return false
    }
  })

describe.runIf(found.ok)('the real box of an app', () => {
  let db: ScoreDb
  let top: string
  let copy: string
  let apps: WorkApps
  const errors: unknown[] = []
  const installationId = randomBytes(8).toString('hex')

  const server = () =>
    liveApps({
      config: loadConfig({
        ...{ SCORE_MODE: 'live', SCORE_HOME: join(top, 'home') },
        ...{ SCORE_WORKSPACES: join(top, 'work'), HERMES_HOME: join(top, 'hermes') },
      }),
      ...{ db, clock: realClock, installationId, madeUp: false },
      seals: { seal: () => '', open: () => ({ VALUE }) },
      ...({} as { ingest: never; media: never; desks: never; coding: never }),
      onError: (error) => void errors.push(error),
    })
  const start = async (command = 'node app.mjs one', on = apps) => {
    const setting = { folder: '/project', command, address: 'http://localhost:4123', values: [] }
    for (let n = 0; ; n += 1)
      try {
        return await on.start({ setting, copy }, never)
      } catch (error) {
        if (n > 100 || !(error as Error).message.includes('still looking')) throw error
        await realClock.sleep(100, never)
      }
  }
  const said = (line: Duplex, words: string) =>
    new Promise<string>((resolve) => {
      let all = ''
      line.on('data', (bytes) => (all += String(bytes)))
      line.on('end', () => (line.destroy(), resolve(all)))
      line.on('close', () => resolve(all))
      line.write(words)
      line.resume()
    })
  const get = async (app: Awaited<ReturnType<typeof start>>, path: string, value?: string) => {
    const query = value === undefined ? '' : `?path=${encodeURIComponent(value)}`
    const line = (await app.way.connect())!
    const answer = await said(line, `GET ${path}${query} HTTP/1.1\r\nHost: localhost:4123\r\nConnection: close\r\n\r\n`) // prettier-ignore
    const body = answer.slice(answer.indexOf('\r\n\r\n') + 4)
    return JSON.parse(/chunked/i.test(answer) ? body.split('\r\n')[1]! : body) as unknown
  }
  const nothingLeft = async () => {
    for (let n = 0; n < 200 && processesWith('sleep 7654322').length > 0; n += 1)
      await realClock.sleep(50, never)
    expect(processesWith('sleep 7654322')).toEqual([])
    expect(db.sqlite.prepare('SELECT 1 FROM work_app_runs').all()).toEqual([])
    const places = join(top, 'work', 'desks', '.apps')
    expect(existsSync(places) ? readdirSync(places) : []).toEqual([])
  }

  beforeAll(async () => {
    top = realpathSync(mkdtempSync(join(tmpdir(), 'apps-')))
    copy = join(top, 'copy')
    for (const name of ['home', 'work', 'copy', 'person']) mkdirSync(join(top, name))
    writeFileSync(join(copy, 'app.mjs'), APP)
    writeFileSync(join(top, 'person', '.env'), 'made-up canary')
    db = openDatabase(join(top, 'score.db'))
    migrate(db, migrationDir)
    apps = server()
    await apps.cleanUp()
  }, 60_000)
  afterAll(async () => {
    await apps.close()
    db.close()
    rmSync(top, { recursive: true, force: true })
    expect(errors).toEqual([])
  })

  test('it runs from the copy with the person’s values, and reaches nothing else', async () => {
    const score = createServer((_, response) => response.end('x'))
    await new Promise<void>((resolve) => score.listen(0, '127.0.0.1', resolve))
    const { port } = score.address() as AddressInfo
    const app = await start()
    const look = (await get(app, '/look')) as { env: Record<string, string>; home: string[]; args: string[] } // prettier-ignore
    expect(look).toMatchObject({ args: ['one'], home: [], env: { VALUE, PORT: '4123' } })
    expect(Object.keys(look.env).sort()).toEqual(['BROWSER', 'HOME', 'LANG', 'PATH', 'PORT', 'PWD', 'TMPDIR', 'VALUE'].filter((name) => name !== 'PWD' || name in look.env)) // prettier-ignore
    expect(processesWith(VALUE)).toEqual([])
    expect(await get(app, '/write', join(copy, 'data.db'))).toBe('done')
    expect(readFileSync(join(copy, 'data.db'), 'utf8')).toBe('written')
    for (const path of [join(top, 'person', '.env'), join(top, 'score.db'), '/etc/shadow'])
      expect([path, await get(app, '/read', path)]).toEqual([path, expect.stringMatching(/^E[A-Z]+$/)]) // prettier-ignore
    for (const to of [
      { host: '127.0.0.1', port },
      { host: '192.0.2.1', port: 443 },
      { path: '/run/docker.sock' },
      { path: `${process.env['XDG_RUNTIME_DIR']}/bus` },
    ])
      expect([to, await get(app, '/reach', JSON.stringify(to))]).not.toEqual([to, 'reached'])
    expect(processesWith('sleep 7654322')).not.toEqual([])
    await app.end()
    expect(await app.way.connect()).toBeNull()
    await nothingLeft()
    await new Promise((resolve) => score.close(resolve))
  }, 60_000)

  test('one that ends at once says why, without the values; nothing stays', async () => {
    const failed = await start('node app.mjs ends').catch((error: Error) => error.message)
    expect(failed).toBe('The app didn’t start. The app ended with 3.\nno table “orders” [redacted]')
    expect(await start('no-such-program').catch((error: Error) => error.message)).toContain('Score couldn’t start it: ENOENT') // prettier-ignore
    await nothingLeft()
  }, 60_000)

  test('a server that starts after a crash ends what is left; closing ends the rest', async () => {
    await start()
    expect(processesWith('sleep 7654322')).not.toEqual([])
    // The first server is never told: it "crashed".
    const next = server()
    await next.cleanUp()
    await nothingLeft()
    await start('node app.mjs two', next)
    await next.close()
    await nothingLeft()
    await expect(start('node app.mjs three', next)).rejects.toThrow('Score is closing.')
  }, 60_000)
})
