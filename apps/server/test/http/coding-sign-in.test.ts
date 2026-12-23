import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, test, vi } from 'vitest'
import { CodingSignInSchema } from '@score/contract'
import {
  app,
  boot,
  coding,
  db,
  dir,
  home,
  request,
  setEnv,
  setupCodingRuntime,
} from '../runtimes/coding-runtime-helpers.ts'

// RT.CX-1: who may ask, start and end the sign-in, and that its code stays in that one answer.
setupCodingRuntime()
const URL_ = '/api/coding-agents/runtimes/codex/sign-in'
const PASSWORD = 'made-up-password-0003'
const CODE = 'TEST-00000'

async function ready(login = 'ok') {
  setEnv('CODEX_HOME', join(dir, 'codex'))
  setEnv('SCORE_CODING_FAKE_LOGIN', login)
  setEnv('SCORE_CODING_FAKE_LOGIN_MS', '60000')
  await coding.close()
  await app.close()
  await boot({ graceMs: 200 })
  const set = await request('PUT', '/api/session/security/password', { password: PASSWORD })
  expect(set.statusCode, set.body).toBeLessThan(300)
}
const view = async () => CodingSignInSchema.parse((await request('GET', URL_)).json())

test('an unpaired browser gets nothing, with or without a running sign-in', async () => {
  await ready()
  expect((await request('POST', URL_, { password: PASSWORD })).statusCode).toBe(202)
  await vi.waitFor(async () => expect((await view()).run?.state).toBe('waiting'), 20_000)
  const id = (await view()).run!.id
  for (const [method, url] of [
    ['GET', URL_],
    ['POST', URL_],
    ['DELETE', `${URL_}/${id}`],
  ] as const) {
    const answer = await app.inject({
      method,
      url,
      headers: { 'x-score-client': 'web', authorization: 'Bearer made-up' },
      ...(method === 'POST' ? { payload: { password: PASSWORD } } : {}),
    })
    expect(answer.statusCode).toBe(401)
    expect(answer.headers['cache-control']).toBe('no-store')
    expect(answer.body).not.toContain(CODE)
  }
  expect((await view()).run?.state).toBe('waiting')
})

test('it starts only with the page’s own header and the security password', async () => {
  await ready()
  // Refused before anything else is looked at.
  const foreign = await app.inject({ method: 'POST', url: URL_, payload: { password: PASSWORD } })
  expect(foreign.statusCode).toBe(403)
  expect((await request('POST', URL_, {})).statusCode).toBe(400)
  const wrong = await request('POST', URL_, { password: 'not the password' })
  expect(wrong.json()).toMatchObject({ error: { code: 'wrong_password' } })
  expect((await view()).run).toBeNull()
  expect(
    (await request('POST', URL_.replace('codex', 'claude-code'), { password: PASSWORD }))
      .statusCode,
  ).toBe(400)
})

test('the code is in the guarded answer and nowhere else: no table, no event, no file of Score', async () => {
  await ready()
  await request('POST', URL_, { password: PASSWORD })
  await vi.waitFor(async () => expect((await view()).run?.state).toBe('waiting'), 20_000)
  const answer = await request('GET', URL_)
  expect(answer.headers['cache-control']).toBe('no-store')
  expect(answer.body).toContain(CODE)
  const again = await request('POST', URL_, { password: PASSWORD })
  expect(again.json()).toMatchObject({ run: { id: answer.json().run.id, state: 'waiting' } })

  const tables = db.sqlite.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as {
    name: string
  }[]
  expect(tables.length).toBeGreaterThan(20)
  for (const { name } of tables)
    expect(JSON.stringify(db.sqlite.prepare(`SELECT * FROM "${name}"`).all()), name).not.toMatch(
      /TEST-00000|codex\/device/,
    )
  for (const file of readdirSync(home, { recursive: true, withFileTypes: true }))
    if (file.isFile())
      expect(readFileSync(join(file.parentPath, file.name), 'latin1')).not.toContain(CODE)

  const id = answer.json().run.id as string
  expect((await request('DELETE', `${URL_}/${id}`)).json()).toMatchObject({
    run: { id, state: 'ending' },
  })
  await vi.waitFor(async () => {
    expect((await view()).run).toEqual({ id, state: 'ended', outcome: 'cancelled' })
  }, 20_000)
})

test('only the route and the coding runtime can reach the sign-in: no tool, bridge or stream names it', () => {
  const root = fileURLToPath(new URL('../../src/', import.meta.url))
  const users = readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((file) => file.isFile() && /\.(ts|mjs)$/.test(file.name))
    .map((file) => join(file.parentPath, file.name))
    .filter((path) =>
      /\bCodingSignIn\b|\bcoding\.signIn\b|device-auth/.test(readFileSync(path, 'utf8')),
    )
    .map((path) => relative(root, path))
    .sort()
  expect(users).toEqual([
    'app-routes-system.ts',
    'http/coding-sign-in.ts',
    'runtimes/coding/codex-login-output.ts',
    'runtimes/coding/service-base.ts',
    'runtimes/coding/sign-in.ts',
  ])
})
