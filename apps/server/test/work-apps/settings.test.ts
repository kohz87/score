import fc from 'fast-check'
import { mkdirSync, realpathSync, symlinkSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { homeSealer } from '../../src/auth/sealing.ts'
import { SecurityPassword } from '../../src/auth/security-password.ts'
import { siteOfApp } from '../../src/work-apps/address.ts'
import { appCommandProblem } from '../../src/work-apps/settings.ts'
import { appOfFolder, appSeals } from '../../src/work-apps/store.ts'
import { addAgent, app, coding, db, dir, home, request, setupCodingRuntime } from '../runtimes/coding-runtime-helpers.ts' // prettier-ignore

// What a person says of a project's app (decision 249): who may say it, and what is taken.

setupCodingRuntime()
const PASSWORD = 'made-up-password-0007'
const AT = '/api/coding-agents/coder/work-app'

async function setUp() {
  await new SecurityPassword(home).set(PASSWORD, undefined)
  const seals = appSeals(() => homeSealer(home))
  const stopped: string[] = []
  coding.screens = {
    ...{ begin: () => null, appRuns: () => false, unready: () => null, seals },
    stop: (id) => (stopped.push(id), Promise.resolve()),
  }
  await addAgent()
  const folder = realpathSync(join(dir, 'ws'))
  const body = {
    ...{ folder, command: 'npm run dev', address: 'http://localhost:3000/', password: PASSWORD },
    values: [{ name: 'DATABASE_FILE', value: 'made-up value of an app' }],
  }
  return { body, folder, seals, stopped }
}

test('set with the password; its values are sealed, never sent back, and kept when left out', async () => {
  const { body, folder, seals } = await setUp()
  expect((await request('GET', AT)).json()).toEqual({ unready: null, folders: [{ folder, app: null }] }) // prettier-ignore
  const wrong = await request('PUT', AT, { ...body, password: 'another' })
  expect(wrong.statusCode).toBe(403)
  expect(appOfFolder(db.sqlite, folder)).toBeNull()
  const set = await request('PUT', AT, body)
  expect(set.statusCode, set.body).toBe(200)
  const known = { command: 'npm run dev', address: 'http://localhost:3000', values: ['DATABASE_FILE'] } // prettier-ignore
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

test('the switch is a person’s, not on a phone; off ends the screen at once', async () => {
  const { stopped } = await setUp()
  const set = (browser: boolean) => request('PATCH', '/api/coding-agents/coder', { browser })
  expect((await set(true)).json()).toMatchObject({ browser: true })
  expect(stopped).toEqual([])
  expect((await set(false)).json()).toMatchObject({ browser: false })
  expect(stopped).toEqual(['coder'])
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

test.each(['npm run dev', 'node server.mjs --port=3000', './start', 'pnpm --filter web dev'])(
  '“%s” may start an app',
  (command) => expect(appCommandProblem(command)).toBeNull(),
)
test.each(['sh start', '/bin/bash x', 'npm run dev; id', 'env A=1 node x', 'A=1 node x', 'node $HOME', 'docker compose up', 'a  b', '-x', 'sudo node x', 'node "a b"'])(
  '“%s” may not',
  (command) => expect(appCommandProblem(command)).toMatch(/\.$/),
) // prettier-ignore
