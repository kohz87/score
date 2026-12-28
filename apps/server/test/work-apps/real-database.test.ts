import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { createServer } from 'node:net'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { findBwrap } from '../../src/runtimes/confine/find-bwrap.ts'
import { findPostgres } from '../../src/work-apps/postgres.ts'
import { AppError, AppFailed } from '../../src/work-apps/types.ts'
import { processesWith, realBox } from './real-box.ts'

// Decision 252 and LW-s7: the PostgreSQL beside an app and the packages of the person's folder, in the real box. PostgreSQL is the system's;
// without one, SCORE_TEST_POSTGRES names a folder with its unpacked packages (docs/runbooks/LW-screen-real-check.md).

const found = findBwrap()
const usr = process.env['SCORE_TEST_POSTGRES']
const postgres = findPostgres() ?? (usr ? findPostgres(usr) : null)
if (!postgres) console.info('real-database.test.ts: only partly run (no PostgreSQL)')

const APP = `
import { createServer } from 'node:http'
import { existsSync, writeFileSync } from 'node:fs'
import { connect } from 'node:net'
import { word } from 'made-up'
import { generated } from 'made-up/generated.js'
import { query } from './pg-client.mjs'
const ask = (sql) => query(process.env.MY_DATABASE, sql)
const port = (number) => new Promise((resolve) => {
  const line = connect({ host: '127.0.0.1', port: number })
  line.on('connect', () => (line.destroy(), resolve('reached')))
  line.on('error', (error) => resolve(error.code))
})
createServer(async (request, response) => {
  const url = new URL(request.url, 'http://x')
  const path = url.searchParams.get('path')
  const does = {
    '/': async () => ({ word, generated, orders: await ask('SELECT name FROM orders ORDER BY id') }),
    '/sql': () => ask(path),
    '/port': () => port(Number(path)),
    '/address': () => process.env.MY_DATABASE,
    '/write': () => (writeFileSync(path, 'changed'), 'done'),
  }[url.pathname]
  response.end(JSON.stringify((await does()) ?? 'done'))
}).listen(process.env.PORT, 'localhost')
`
const PREPARE = `
import { writeFileSync } from 'node:fs'
import { query } from './pg-client.mjs'
const ask = (sql) => query(process.env.MY_DATABASE, sql)
const does = {
  migrate: () => ask('CREATE TABLE IF NOT EXISTS orders (id serial PRIMARY KEY, name text NOT NULL)'),
  seed: () => ask("INSERT INTO orders (name) VALUES ('first')"),
  generate: () => writeFileSync('node_modules/made-up/generated.js', "export const generated = 'yes'"),
  broken: () => { console.log('no column “total” in ' + process.env.MY_DATABASE); process.exit(4) },
}
await does[process.argv[2]]()
`
const run = (what: string, onlyNew = false) => ({ command: `node prepare.mjs ${what}`, onlyNew })
const usual = { database: 'MY_DATABASE', prepare: [run('generate'), run('migrate'), run('seed', true)] } // prettier-ignore

describe.runIf(found.ok && postgres !== null)('the real database of an app', () => {
  let box: Awaited<ReturnType<typeof realBox>>
  beforeAll(async () => {
    box = await realBox(postgres)
    writeFileSync(join(box.copy, 'app.mjs'), APP)
    writeFileSync(join(box.copy, 'prepare.mjs'), PREPARE)
    writeFileSync(join(box.copy, 'package.json'), '{"type":"module"}')
    copyFileSync(join(import.meta.dirname, 'pg-client.mjs'), join(box.copy, 'pg-client.mjs'))
    const pack = join(box.project, 'node_modules', 'made-up')
    mkdirSync(pack, { recursive: true })
    writeFileSync(
      join(pack, 'package.json'),
      '{"name":"made-up","type":"module","main":"index.js"}',
    )
    writeFileSync(join(pack, 'index.js'), "export const word = 'from the person’s folder'")
  }, 60_000)
  afterAll(() => box.close())
  const nothingLeft = () => box.nothingLeft(`${box.top}/work/desks/.app-data`)
  const first = { word: 'from the person’s folder', generated: 'yes' }

  test('it is made, filled once, kept for the goal, and new for another one or when asked', async () => {
    const from = performance.now()
    const app = await box.start(usual)
    const took = performance.now() - from
    expect(await box.get(app, '/')).toEqual({ ...first, orders: [['first']] })
    console.info(`a new database, three commands and the first page after ${Math.round(took)} ms`)
    await box.get(app, '/sql', "INSERT INTO orders (name) VALUES ('second')")
    // Two at once would spoil its files.
    await expect(box.start(usual)).rejects.toThrow('still uses its database')
    await app.end()
    await nothingLeft()

    const again = performance.now()
    const next = await box.start(usual)
    console.info(`the same database again: ${Math.round(performance.now() - again)} ms`)
    expect(await box.get(next, '/')).toEqual({ ...first, orders: [['first'], ['second']] })
    const other = await box.start({ ...usual, goalId: 'goal-2' })
    expect(await box.get(other, '/')).toEqual({ ...first, orders: [['first']] })
    await Promise.all([next.end(), other.end()])
    const fresh = await box.start({ ...usual, newData: true })
    expect(await box.get(fresh, '/')).toEqual({ ...first, orders: [['first']] })
    await fresh.end()
    await nothingLeft()

    await box.apps.tidy((goalId) => goalId === 'goal-1')
    expect(readdirSync(join(box.top, 'work', 'desks', '.app-data'))).toEqual(['goal-1'])
  }, 120_000)

  test('only its own app reaches it, and it reaches no other', async () => {
    const stranger = createServer((line) => line.destroy())
    await new Promise<void>((resolve) => stranger.listen(0, '127.0.0.1', resolve))
    const { port } = stranger.address() as { port: number }
    const app = await box.start(usual)
    const address = new URL((await box.get(app, '/address')) as string)
    expect(await box.get(app, '/port', address.port)).toBe('reached')
    expect(await box.get(app, '/port', String(port))).toBe('ECONNREFUSED')
    expect(processesWith(address.password)).toEqual([])
    // This computer has no such port open for it, nor a socket.
    const listening = readFileSync('/proc/net/tcp', 'utf8').split('\n').filter((row) => / 0A /.test(row)) // prettier-ignore
    const here = `0100007F:${Number(address.port).toString(16).toUpperCase().padStart(4, '0')}`
    if (!existsSync('/run/postgresql')) expect(listening.join('\n')).not.toContain(here)
    await app.end()
    await nothingLeft()
  }, 60_000)

  test('whatever the app does to its packages, the person’s own stay as they are', async () => {
    const pack = join(box.project, 'node_modules', 'made-up')
    const app = await box.start(usual)
    await box.get(app, '/write', join(box.copy, 'node_modules', 'made-up', 'index.js'))
    await box.get(app, '/write', join(box.copy, 'node_modules', 'new.js'))
    await app.end()
    expect(readFileSync(join(pack, 'index.js'), 'utf8')).toContain('from the person’s folder')
    expect(readdirSync(pack).sort()).toEqual(['index.js', 'package.json'])
    expect(readdirSync(join(box.project, 'node_modules'))).toEqual(['made-up'])
    expect(readdirSync(join(box.copy, 'node_modules'))).toEqual([])
    await nothingLeft()
  }, 60_000)

  test('a command that fails is named with what it said, and the next start begins with a new database', async () => {
    const goalId = 'goal-3'
    const prepare = [...usual.prepare, run('broken')]
    const failed = await box
      .start({ ...usual, prepare, goalId })
      .catch((error: Error) => error.message)
    expect(failed).toContain('What runs before it didn’t work.')
    expect(failed).toContain('“node prepare.mjs broken” ended with 4.')
    console.info(/PostgreSQL is up after \d+ ms/.exec(failed as string)?.[0])
    expect(failed).toContain('no column “total” in [redacted]')
    await nothingLeft()
    const app = await box.start({ ...usual, goalId })
    expect(await box.get(app, '/')).toEqual({ ...first, orders: [['first']] })
    await app.end()
  }, 60_000)

  // LW-s-10: the agent was told nothing it could do, and the second time the goal was paused.
  test('damaged data, or those of another version, are named with what helps, and don’t count to the pause', async () => {
    const goalId = 'goal-6'
    const data = join(box.top, 'work', 'desks', '.app-data', goalId, 'database', 'pg')
    await (await box.start({ ...usual, goalId })).end()
    for (const [file, content] of [
      ['PG_VERSION', '9\n'],
      ['global/pg_control', 'x'],
    ] as const) {
      writeFileSync(join(data, file), content)
      const failed = await box.start({ ...usual, goalId }).catch((error: Error) => error)
      expect(failed).toBeInstanceOf(AppError)
      expect(failed).not.toBeInstanceOf(AppFailed)
      expect((failed as Error).message).toContain('“new_data”: true')
      const again = await box.start({ ...usual, goalId, newData: true })
      expect(await box.get(again, '/')).toEqual({ ...first, orders: [['first']] })
      await again.end()
    }
    await nothingLeft()
  }, 60_000)

  // LW-s-11
  test('an app that can’t be ended keeps its files to itself, and the goal gets a database all the same', async () => {
    const goalId = 'goal-7'
    const top = join(box.top, 'work', 'desks', '.app-data', goalId)
    await (await box.start({ ...usual, goalId })).end()
    const old = readFileSync(join(top, 'user'), 'utf8')
    // What the keeper leaves behind then: the row.
    box.db.sqlite.prepare("INSERT INTO work_app_runs VALUES ('left', ?, 1, '0@x', 'u', 'now')").run(old) // prettier-ignore
    const app = await box.start({ ...usual, goalId })
    expect(existsSync(join(top, `aside-${old}`, 'pg'))).toBe(true)
    await app.end()
    await box.apps.tidy(() => false)
    expect(existsSync(top)).toBe(true)
    box.db.sqlite.exec("DELETE FROM work_app_runs WHERE id = 'left'")
    await box.apps.tidy(() => false)
    expect(existsSync(top)).toBe(false)
    await nothingLeft()
  }, 60_000)

  test('a low disk ends the database with the app', async () => {
    const goalId = 'goal-5'
    const app = await box.start({ ...usual, goalId })
    box.disk.left = 0
    await nothingLeft()
    box.disk.left = Infinity
    expect(app.gone()).toContain('Score stopped it')
    const again = await box.start({ ...usual, goalId })
    expect(await box.get(again, '/')).toEqual({ ...first, orders: [['first']] })
    await again.end()
  }, 60_000)

  test('a server that starts after a crash finds the data as it was', async () => {
    const goalId = 'goal-4'
    const app = await box.start({ ...usual, goalId })
    await box.get(app, '/sql', "INSERT INTO orders (name) VALUES ('kept')")
    const next = box.server()
    await next.cleanUp()
    await nothingLeft()
    const again = await box.start({ ...usual, goalId }, next)
    expect(await box.get(again, '/')).toEqual({ ...first, orders: [['first'], ['kept']] })
    await next.close()
    await nothingLeft()
  }, 60_000)
})

describe.runIf(found.ok)('without PostgreSQL', () => {
  test('nothing starts, and the sentence has the command for the person', async () => {
    const box = await realBox(null)
    writeFileSync(join(box.copy, 'app.mjs'), '')
    symlinkSync(box.top, join(box.project, 'node_modules'))
    expect(box.apps.needsPostgres()).toBe('sudo apt install postgresql')
    await expect(box.start(usual)).rejects.toThrow('has to run: sudo apt install postgresql')
    await box.close()
  }, 60_000)
})
