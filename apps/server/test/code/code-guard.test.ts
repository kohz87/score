import fs from 'node:fs'
import path from 'node:path'
import { Readable } from 'node:stream'
import Fastify from 'fastify'
import { expect, test } from 'vitest'
import { SESSION_COOKIE } from '../../src/auth/cookies.ts'
import { PairingService } from '../../src/auth/pairing.ts'
import { registerErrorHandlers } from '../../src/errors.ts'
import { registerCodeChangesRoutes } from '../../src/http/code-changes.ts'
import { registerCodeCommandRoutes } from '../../src/http/code-commands.ts'
import { registerCodeCommentRoutes } from '../../src/http/code-comments.ts'
import { registerCodeFileRoutes } from '../../src/http/code-files.ts'
import { registerCodeGitRoutes } from '../../src/http/code-git.ts'
import { registerCodeRemoteRoutes } from '../../src/http/code-remote.ts'
import { migrate } from '../../src/db/index.ts'
import { migrationDir, open } from '../db-helpers.ts'

// U4-9b, over every route of Code that there is: also one that is added tomorrow.

const HTTP = path.join(import.meta.dirname, '../../src/http')
const READS = ['GET', 'HEAD']

function everyRoute() {
  const db = open()
  migrate(db, migrationDir)
  const app = Fastify()
  registerErrorHandlers(app)
  app.decorate('pairing', new PairingService())
  const routes: { method: string; url: string }[] = []
  app.addHook('onRoute', ({ method, url }) => {
    for (const one of [method].flat()) routes.push({ method: one, url })
  })
  /** Whatever a handler touches first. */
  const reached: string[] = []
  const part = (name: string) =>
    new Proxy({} as never, {
      get(_, key) {
        reached.push(`${name}.${String(key)}`)
        throw new Error('A handler ran')
      },
    })
  const deps = {
    ...{ db, folders: part('folders'), changed: part('changed'), commands: part('commands') },
    ...{ asks: part('asks'), git: part('git'), remote: part('remote') },
    ...{ comments: part('comments'), presence: part('presence'), reviews: part('reviews') },
    ...{ changes: part('changes'), screen: part('screen') },
  }
  registerCodeChangesRoutes(app, deps)
  registerCodeFileRoutes(app, deps)
  registerCodeCommandRoutes(app, deps)
  registerCodeGitRoutes(app, deps)
  registerCodeRemoteRoutes(app, deps)
  registerCodeCommentRoutes(app, deps)
  return { app, db, routes, reached }
}
const addressOf = (url: string) => url.replace(':ref', 'agent%3Abuilder').replace(':id', 'x')

test('U4-9b: a browser that is removed while it holds its request back changes nothing, on any route', async () => {
  const { app, routes, reached } = everyRoute()
  await app.ready()
  const writing = routes.filter(({ method }) => !READS.includes(method))
  expect(writing.length).toBeGreaterThanOrEqual(18)
  for (const { method, url } of writing) {
    const name = `${method} ${url}`
    const cookie = `${SESSION_COOKIE}=${app.pairing.createSession()}`
    const payload = Readable.from(
      (async function* () {
        yield Buffer.from(' ')
        app.pairing.revoke(cookie)
        yield Buffer.from('{}')
      })(),
    )
    const headers = { cookie, 'content-type': 'application/json' }
    const request = { method: method as 'POST', url: addressOf(url), headers }
    expect((await app.inject({ ...request, payload })).statusCode, name).toBe(401)
    // One that was never paired is sent away before its body is read: this one can't be.
    const early = { ...request, headers: { ...headers, cookie: '' }, payload: '{' }
    expect((await app.inject(early)).statusCode, name).toBe(401)
  }
  expect(reached).toEqual([])
  await app.close()
})

test('U4-9b: every reading route needs a paired browser, and no answer of Code is kept', async () => {
  const { app, routes, reached } = everyRoute()
  await app.ready()
  const reading = routes.filter(({ method }) => method === 'GET')
  expect(reading.length).toBeGreaterThanOrEqual(10)
  for (const { url } of reading) {
    const answer = await app.inject({ method: 'GET', url: addressOf(url) })
    expect(answer.statusCode, url).toBe(401)
    const cookie = `${SESSION_COOKIE}=${app.pairing.createSession()}`
    const paired = await app.inject({ method: 'GET', url: addressOf(url), headers: { cookie } })
    expect(paired.statusCode, url).not.toBe(401)
    expect(paired.headers['cache-control'], url).toBe('no-store')
  }
  expect(reached.length).toBeGreaterThan(0)
  await app.close()
})

test('U4-9b: every file with routes of Code makes them inside `codeRoutes`, and nothing else does', () => {
  const names = fs.readdirSync(HTTP, { recursive: true, encoding: 'utf8' })
  const files = names.filter((name) => name.endsWith('.ts')).map((name) => ({
    ...{ name, text: fs.readFileSync(path.join(HTTP, name), 'utf8') },
  })) // prettier-ignore
  const withRoutes = files.filter(({ text }) => /['"`]\/api\/code\//.test(text))
  expect(withRoutes.map(({ name }) => name).sort()).toEqual([
    ...[
      'code-changes.ts',
      'code-commands.ts',
      'code-comments.ts',
      'code-files.ts',
      'code-git.ts',
      'code-remote.ts',
    ],
  ])
  for (const { name, text } of withRoutes) {
    expect(text.match(/\bcodeRoutes\(app, /g), name).toHaveLength(1)
    // On the app itself it would be outside the guard.
    expect(text, name).not.toMatch(/\bapp\s*\.\s*(?:get|post|put|patch|delete|route|register|all)\b/) // prettier-ignore
    expect(text, name).not.toMatch(/registerFolderFiles\(app/)
  }
})
