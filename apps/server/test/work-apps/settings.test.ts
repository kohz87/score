import fc from 'fast-check'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, expect, test } from 'vitest'
import { homeSealer } from '../../src/auth/sealing.ts'
import { SecurityPassword } from '../../src/auth/security-password.ts'
import { siteOfApp } from '../../src/work-apps/address.ts'
import { appCommandProblem } from '../../src/work-apps/settings.ts'
import { listRefusal } from '../../src/runtimes/coding/long-work/list-rule.ts'
import { appCommands } from '../../src/runtimes/coding/long-work/goal-list.ts'
import { appOfFolder, appSeals } from '../../src/work-apps/store.ts'
import { addAgent, app, coding, db, dir, home, request, setupCodingRuntime } from '../runtimes/coding-runtime-helpers.ts' // prettier-ignore

// What a person says of a project's app (decision 250): who may say it, and what is taken.

setupCodingRuntime()
const PASSWORD = 'made-up-password-0007'
const AT = '/api/coding-agents/coder/work-app'

const SCRIPTS = JSON.stringify({
  scripts: {
    dev: 'x',
    start: 'x',
    seed: 'x',
    lint: 'x',
    build: 'x',
    'db:push': 'x',
    out: 'npm publish',
    setup: 'npm run db:deploy',
    'db:deploy': 'prisma migrate deploy',
    far: 'npm run setup && npm run out',
  },
})

let noDesktop: string | null = null
/** Asked so often it was a desktop; then what operates it had been removed. */
let removedAfter = Infinity
async function setUp() {
  noDesktop = null
  removedAfter = Infinity
  await new SecurityPassword(home).set(PASSWORD, undefined)
  const seals = appSeals(() => homeSealer(home))
  const stopped: string[] = []
  coding.screens = {
    ...{
      begin: () => null,
      appRuns: () => false,
      unready: () => null,
      noDesktop: () => ((removedAfter -= 1) < 0 ? 'It isn’t set up.' : noDesktop),
      needsPostgres: () => null,
      hasRoom: () => Promise.resolve(true),
      seals,
    },
    stop: (id) => (stopped.push(id), Promise.resolve()),
  }
  await addAgent()
  const folder = realpathSync(join(dir, 'ws'))
  writeFileSync(join(folder, 'package.json'), SCRIPTS)
  const body = {
    ...{ folder, command: 'npm run dev', address: 'http://localhost:3000/', password: PASSWORD },
    values: [{ name: 'DATABASE_FILE', value: 'made-up value of an app' }],
  }
  return { body, folder, seals, stopped }
}

test('set with the password; its values are sealed, never sent back, and kept when left out', async () => {
  const { body, folder, seals } = await setUp()
  expect((await request('GET', AT)).json()).toEqual({ unready: null, needsPostgres: null, folders: [{ folder, app: null }] }) // prettier-ignore
  const wrong = await request('PUT', AT, { ...body, password: 'another' })
  expect(wrong.statusCode).toBe(403)
  expect(appOfFolder(db.sqlite, folder)).toBeNull()
  const set = await request('PUT', AT, body)
  expect(set.statusCode, set.body).toBe(200)
  const known = { command: 'npm run dev', address: 'http://localhost:3000', values: ['DATABASE_FILE'], database: null } // prettier-ignore
  expect(set.json().folders).toEqual([{ folder, app: known }])
  const again = { ...body, command: 'npm start', values: [{ name: 'DATABASE_FILE' }] }
  expect((await request('PUT', AT, again)).body).not.toContain('made-up value')
  const row = appOfFolder(db.sqlite, folder)!
  expect(JSON.stringify(row)).not.toContain('made-up value')
  expect(seals.open(row)).toEqual({ DATABASE_FILE: 'made-up value of an app' })
  // Sealed for this folder and name.
  expect(() => seals.open({ ...row, folder: '/other' })).toThrow('does not open')
  await request('DELETE', `${AT}?folder=${encodeURIComponent(folder)}`)
  expect(appOfFolder(db.sqlite, folder)).toBeNull()
})

test('only a paired person on a computer; only a folder the agent works in', async () => {
  const { body } = await setUp()
  const send = (headers: Record<string, string>) =>
    app.inject({ method: 'PUT', url: AT, headers: { 'x-score-client': 'web', ...headers }, payload: body }) // prettier-ignore
  expect((await send({})).statusCode).toBe(401)
  const phone = 'Mozilla/5.0 (Linux; Android 16; Pixel) AppleWebKit/537.36 Chrome/140.0 Mobile Safari/537.36' // prettier-ignore
  const cookie = await pairedCookie()
  const onPhone = await send({ cookie, 'user-agent': phone })
  expect([onPhone.statusCode, onPhone.json().error.message]).toEqual([403, 'You can change this on a computer.']) // prettier-ignore
  const change = (payload: object) =>
    app.inject({ method: 'PATCH', url: '/api/coding-agents/coder', headers: { 'x-score-client': 'web', cookie, 'user-agent': phone }, payload }) // prettier-ignore
  const on = await change({ browser: true })
  expect([on.statusCode, on.json().error.message]).toEqual([
    403,
    'You can change this on a computer.',
  ])
  expect((await change({ name: 'Other' })).statusCode).toBe(200)
  const other = join(dir, 'other')
  mkdirSync(other)
  symlinkSync(other, join(dir, 'ws', 'link'))
  for (const folder of [other, join(dir, 'ws', 'link'), '/'])
    expect((await request('PUT', AT, { ...body, folder })).statusCode).toBe(422)
  for (const values of [
    [{ name: 'PORT', value: '1' }],
    [{ name: 'NEW' }],
    [{ name: 'LD_PRELOAD', value: 'x' }],
  ])
    // prettier-ignore
    expect((await request('PUT', AT, { ...body, values })).statusCode).toBe(422)
})

test('a database is kept as it was said', async () => {
  const { body, folder } = await setUp()
  const set = await request('PUT', AT, { ...body, database: 'DATABASE_URL' })
  expect(set.statusCode, set.body).toBe(200)
  expect(set.json().folders[0].app).toMatchObject({ database: 'DATABASE_URL' })
  await request('PUT', AT, body)
  expect(appOfFolder(db.sqlite, folder)).toMatchObject({ database: null })
  for (const wrong of [
    { database: 'PORT' },
    { database: 'LD_PRELOAD' },
    { database: 'DATABASE_FILE' },
    // It has a list of its own.
    { prepare: [] },
  ]) {
    const no = await request('PUT', AT, { ...body, ...wrong })
    expect([no.statusCode >= 400, no.statusCode < 500]).toEqual([true, true])
  }
})

test('what runs before the app is on the project’s one list, in its order and by the rules of the app', async () => {
  const { folder } = await setUp()
  const add = (command: string, runs: string, password = PASSWORD) =>
    request('POST', '/api/coding-agents/coder/goal-commands', { command, folder, runs, password })
  expect((await add('npm run seed', 'new', 'another')).statusCode).toBe(403)
  // In a goal's copy this could reach a real database; in the box of the app there is only its own.
  const migrate = 'npx prisma migrate deploy'
  expect((await add(migrate, 'start')).statusCode).toBe(422)
  expect((await add('sh -c x', 'app')).statusCode).toBe(422)
  for (const [command, runs] of [
    [migrate, 'app'],
    ['npm run lint', 'check'],
    ['npm run seed', 'new'],
    ['npm run build', 'app'],
  ] as const)
    expect((await add(command, runs)).statusCode, command).toBe(200)
  const listed = [
    { command: migrate, onlyNew: false },
    { command: 'npm run seed', onlyNew: true },
    { command: 'npm run build', onlyNew: false },
  ]
  expect(appCommands(db.sqlite, folder)).toEqual(listed)
  expect(appCommands(db.sqlite, '/other')).toEqual([])
  // Never twice before one start.
  expect((await add('npm run seed', 'app')).statusCode).toBe(409)
  for (let n = listed.length; n < 10; n++) expect((await add(`make step${n}`, 'app')).statusCode).toBe(200) // prettier-ignore
  expect((await add('make more', 'new')).body).toContain('At most 10 commands')
  expect((await add('make more', 'check')).statusCode).toBe(200)
})

test('the switch is a person’s, not on a phone; off ends the screen at once', async () => {
  const { stopped } = await setUp()
  const set = (browser: boolean) => request('PATCH', '/api/coding-agents/coder', { browser })
  expect((await set(true)).json()).toMatchObject({ browser: true })
  expect(stopped).toEqual([])
  expect((await set(false)).json()).toMatchObject({ browser: false })
  expect(stopped).toEqual(['coder'])
})

test('a coding agent has no screen, a browser or a desktop: one turned on turns the other off, and what it had ends', async () => {
  const { stopped } = await setUp()
  const set = (payload: object) => request('PATCH', '/api/coding-agents/coder', payload)
  expect((await set({ browser: true })).json()).toMatchObject({ browser: true, desktop: false })
  expect((await set({ desktop: true })).json()).toMatchObject({ browser: false, desktop: true })
  expect(stopped).toEqual(['coder'])
  // An older page, or the phone, that knows only the browser changes nothing it doesn’t name.
  expect((await set({ effort: null })).json()).toMatchObject({ browser: false, desktop: true })
  expect((await set({ browser: true })).json()).toMatchObject({ browser: true, desktop: false })
  expect((await set({ browser: true, desktop: true })).statusCode).toBe(400)
  expect((await set({ browser: false })).json()).toMatchObject({ browser: false, desktop: false })
  expect(stopped).toHaveLength(3)
})

test('a desktop that can’t start here isn’t turned on, and the answer says why; off always goes', async () => {
  await setUp()
  const set = (desktop: boolean) => request('PATCH', '/api/coding-agents/coder', { desktop })
  expect((await set(true)).statusCode).toBe(200)
  noDesktop = 'Install “xfwm4” first.'
  expect((await set(false)).statusCode).toBe(200)
  const refused = await set(true)
  expect([refused.statusCode, refused.body]).toEqual([422, expect.stringContaining('Install “xfwm4” first.')]) // prettier-ignore
})

test('LD-21: a press that is under way while what operates a desktop is removed turns nothing on', async () => {
  await setUp()
  removedAfter = 1
  const refused = await request('PATCH', '/api/coding-agents/coder', { desktop: true, name: 'New' })
  expect([refused.statusCode, refused.body]).toEqual([422, expect.stringContaining('It isn’t set up.')]) // prettier-ignore
  expect(db.sqlite.prepare("SELECT desktop, name FROM coding_agents WHERE id = 'coder'").get()).toMatchObject({ desktop: 0, name: expect.not.stringMatching('New') as string }) // prettier-ignore
})

async function pairedCookie() {
  const paired = await app.inject({
    ...{ method: 'POST', url: '/api/session/pair', headers: { 'x-score-client': 'web' } },
    payload: { token: app.pairing.createToken() },
  })
  return paired.headers['set-cookie']!.toString().split(';')[0]!
}

test('an address is a name of this computer with a port of its own, whatever is typed', () => {
  const part = fc.constantFrom('localhost', '127.0.0.1', '10.0.0.1', 'a.localhost', 'localhost.example', '[::1]', 'x@localhost', '0x7f.1', '2130706433', 'localhost%2eexample') // prettier-ignore
  const typed = fc.oneof(
    fc
      .tuple(
        fc.constantFrom('http', 'https', 'file', 'ws'),
        part,
        fc.nat(70_000),
        fc.constantFrom('', '/', '/x', '?x', '#x'),
      ) // prettier-ignore
      .map(([scheme, host, port, rest]) => `${scheme}://${host}:${port}${rest}`),
    fc.string(),
  )
  let taken = 0
  fc.assert(
    fc.property(typed, (text) => {
      const site = siteOfApp(text)
      if (site === null) return
      taken += 1
      expect(site).toMatch(/^http:\/\/(?:localhost|127\.0\.0\.1|a\.localhost):\d{4,5}$/)
      expect(Number(new URL(site).port)).toBeGreaterThanOrEqual(1024)
    }),
    { numRuns: 3000 },
  )
  expect(taken).toBeGreaterThan(5)
})

const project = mkdtempSync(join(tmpdir(), 'project-'))
writeFileSync(join(project, 'package.json'), SCRIPTS)
afterAll(() => rmSync(project, { recursive: true }))

test.each(['npm run dev', 'npm start', 'pnpm run dev', 'node server.mjs --port=3000', './start', 'npx prisma generate', 'npx prisma migrate deploy', 'npx prisma db push', 'npx prisma migrate reset --force', 'prisma db push', 'npm run db:push', 'npm run build', 'npm run setup'])(
  '“%s” may run in the box of an app',
  (command) => expect(appCommandProblem(command, project)).toBeNull(),
) // prettier-ignore
test.each(['sh start', '/bin/bash x', 'npm run dev; id', 'env A=1 node x', 'A=1 node x', 'node $HOME', 'a  b', '-x', 'sudo node x', 'node "a b"', 'git push', 'git reset --hard', 'npm publish', 'rm -rf data', 'npm run a && npm run b', 'npm run other', 'npm run out', 'npm run far', 'npx cowsay', 'npx prisma x --require=y', 'npm --prefix ../x start', 'curl x'])(
  '“%s” may not',
  (command) => expect(appCommandProblem(command, project)).toMatch(/\.$/),
) // prettier-ignore

test('LW-s10: the box takes nothing more than the lists do, but database tools, their words and “npm start”', () => {
  const word = fc.constantFrom('npm', 'npx', 'node', 'git', 'prisma', 'psql', 'curl', 'run', 'push', 'deploy', 'reset', 'start', 'publish', 'dev', 'x.mjs', '--force', '-r', 'rm', 'sh', '&&') // prettier-ignore
  fc.assert(
    fc.property(fc.array(word, { minLength: 1, maxLength: 5 }), (words) => {
      const command = words.join(' ')
      const [inside, outside] = [listRefusal(command, true), listRefusal(command)]
      if (outside === null) expect(inside, command).toBeNull()
      else if (inside === null) {
        expect(command).toMatch(/\b(?:prisma|push|deploy|reset|start)\b/)
        expect(command).not.toMatch(/\b(?:git|publish|rm|sh)\b|&|^(?:curl|psql)\b/)
      }
    }),
    { numRuns: 5000 },
  )
})
