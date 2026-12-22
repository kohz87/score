import fc from 'fast-check'
import Fastify from 'fastify'
import { createHash } from 'node:crypto'
import { chmodSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { loadSealingKey, sealer } from '../../src/auth/sealing.ts'
import { SecurityPassword } from '../../src/auth/security-password.ts'
import { requestIdempotency } from '../../src/http/idempotency.ts'
import { dir } from '../db-helpers.ts'
import {
  agent,
  madeUpKey,
  PASSWORD,
  refusal,
  withProvider,
  world,
} from './model-providers-helpers.ts'

// A failed assertion must not print a key: whole keys are compared to true or false.

test('a key goes in once and is named by its last four characters, then removed', async () => {
  const { request, putKey, row, keys } = await withProvider()
  const key = madeUpKey()
  const stored = await putKey(key)
  expect(stored.statusCode).toBe(200)
  expect(stored.json()).toMatchObject({
    key: { source: 'stored', last4: key.slice(-4) },
    keyProblem: null,
  })
  expect(keys.keyFor(row()!) === key).toBe(true)
  const wrong = await request('DELETE', '/example/key', { password: 'made-up wrong' })
  expect(refusal(wrong)).toEqual([403, 'wrong_password'])
  expect(row()?.keySealed).not.toBeNull()
  const removed = await request('DELETE', '/example/key', { password: PASSWORD })
  expect(removed.json()).toMatchObject({ key: null, keyProblem: null })
  expect(row()?.keySealed).toBeNull()
})

test('wrong, locked out, not set, not there: the password decides before anything else', async () => {
  const security = new SecurityPassword(dir)
  const { putKey, request, row } = await withProvider({ security })
  expect(refusal(await putKey(madeUpKey()))).toEqual([409, 'password_not_set'])
  await security.set(PASSWORD, undefined)
  // Also for a provider that doesn't exist.
  const nobody = { key: madeUpKey(), password: 'made-up wrong', acceptReaders: [] }
  expect(refusal(await request('PUT', '/nobody/key', nobody))).toEqual([403, 'wrong_password'])
  for (let n = 0; n < 4; n++)
    expect(refusal(await putKey(madeUpKey(), { password: 'made-up wrong' }))).toEqual([
      403,
      'wrong_password',
    ])
  expect(refusal(await putKey(madeUpKey()))).toEqual([429, 'too_many_attempts'])
  expect(row()?.keySealed).toBeNull()
  const without = await withProvider({ security: null })
  expect(refusal(await without.putKey(madeUpKey()))).toEqual([501, 'unsupported'])
})

test('a key with a space, another character or the wrong length is refused, never trimmed', async () => {
  const { putKey, row } = await withProvider()
  const key = madeUpKey()
  for (const odd of [` ${key}`, `${key} `, `${key}\n`, `${key}é`, 'a'.repeat(15), 'a'.repeat(513)])
    expect(refusal(await putKey(odd))).toEqual([400, 'bad_request'])
  expect(row()?.keySealed).toBeNull()
  expect((await putKey('a'.repeat(16))).statusCode).toBe(200)
  expect((await putKey('b'.repeat(512))).statusCode).toBe(200)
})

test('a web address in the key field is a mistake the answer names, not a broken key file; nothing is stored', async () => {
  const { putKey, row } = await withProvider()
  await fc.assert(
    fc.asyncProperty(
      fc.constantFrom('https', 'http', 'HTTPS', 'ftp'),
      fc.stringMatching(/^[a-z0-9]{8,40}\.example(\/[a-z0-9]{0,20})?$/),
      async (scheme, rest) => {
        const answer = await putKey(`${scheme}://${rest}`)
        expect(refusal(answer)).toEqual([400, 'bad_request'])
        expect(answer.json().error.message).toContain('web address')
        expect(row()?.keySealed).toBeNull()
      },
    ),
    { numRuns: 20 },
  )
})

test('an agent added since the list was read: refused with the new list, then accepted', async () => {
  const { request, putKey, row, team } = await withProvider()
  team.agents = [
    agent('reviewer', 'codex'),
    agent('lead'),
    agent('writer', 'score'),
    agent('old', null),
  ]
  const seen = (await request('GET', '/key-readers')).json().items
  expect(seen).toEqual([
    { agentId: 'lead', name: 'The lead', engine: 'hermes' },
    { agentId: 'reviewer', name: 'The reviewer', engine: 'codex' },
  ])
  team.agents = [...team.agents, agent('builder')]
  const acceptReaders = ['reviewer', 'lead']
  const refused = await putKey(madeUpKey(), { acceptReaders })
  expect(refusal(refused)).toEqual([409, 'readers_changed'])
  expect(refused.json().error.details.map((r: { agentId: string }) => r.agentId)).toEqual([
    'builder',
    'lead',
    'reviewer',
  ])
  expect(row()?.keySealed).toBeNull()
  // As a set: neither the order nor a repeated name matters, one too many does.
  const all = ['reviewer', 'builder', 'lead', 'lead']
  expect(refusal(await putKey(madeUpKey(), { acceptReaders: [...all, 'designer'] }))).toEqual([
    409,
    'readers_changed',
  ])
  expect((await putKey(madeUpKey(), { acceptReaders: all })).statusCode).toBe(200)
})

test('a team that can’t be read is an error, never an empty list', async () => {
  const { request, putKey, row, team } = await withProvider()
  team.list = async () => {
    throw new Error('made up')
  }
  expect(refusal(await request('GET', '/key-readers'))).toEqual([503, 'agents_unknown'])
  expect(refusal(await putKey(madeUpKey(), { acceptReaders: [] }))).toEqual([503, 'agents_unknown'])
  expect(row()?.keySealed).toBeNull()
})

test('an address that changes while a key is saved: nothing is stored', async () => {
  const { request, putKey, row, team } = await withProvider()
  team.list = async () => {
    const moved = { baseUrl: 'https://other.example', password: PASSWORD }
    expect((await request('PATCH', '/example', moved)).statusCode).toBe(200)
    return team.agents
  }
  expect(refusal(await putKey(madeUpKey()))).toEqual([409, 'conflict'])
  expect(row()).toMatchObject({ origin: 'https://other.example', keySealed: null })
  team.list = async () => {
    expect((await request('DELETE', '/example')).statusCode).toBe(204)
    return team.agents
  }
  expect(refusal(await putKey(madeUpKey()))).toEqual([404, 'not_found'])
})

test('a new address needs the password; another path keeps the key, another origin deletes it', async () => {
  const { request, putKey, row } = await withProvider()
  const move = (baseUrl: string, password?: string) =>
    request('PATCH', '/example', { baseUrl, ...(password ? { password } : {}) })
  await putKey(madeUpKey())
  // The same address in another spelling is no change.
  expect((await move('HTTPS://models.example:443/v1/')).statusCode).toBe(200)
  expect(refusal(await move('https://models.example/v2'))).toEqual([400, 'bad_request'])
  expect(refusal(await move('https://models.example/v2', 'made-up wrong'))).toEqual([
    403,
    'wrong_password',
  ])
  expect(row()?.baseUrl).toBe('https://models.example/v1')
  expect((await move('https://models.example/v2', PASSWORD)).json().key).not.toBeNull()
  for (const other of ['https://models.example:8443', 'https://other.example']) {
    await putKey(madeUpKey())
    expect(row()?.keySealed).not.toBeNull()
    expect((await move(other, PASSWORD)).json()).toMatchObject({ key: null, keyProblem: null })
    expect(row()?.keySealed).toBeNull()
  }
  await putKey(madeUpKey())
  const scheme = { baseUrl: 'http://other.example', local: true, password: PASSWORD }
  expect((await request('PATCH', '/example', scheme)).json().key).toBeNull()
})

test('while the environment gives the key, address and key can’t be changed here', async () => {
  const key = madeUpKey()
  const env = { SCORE_KEY_EXAMPLE: key, SCORE_KEY_EXAMPLE_ORIGIN: 'https://models.example' }
  const { request, putKey } = await withProvider({ env })
  const expected = [409, 'key_from_environment']
  expect(refusal(await putKey(madeUpKey()))).toEqual(expected)
  expect(refusal(await request('DELETE', '/example/key', { password: PASSWORD }))).toEqual(expected)
  const moved = { baseUrl: 'https://other.example', password: PASSWORD }
  expect(refusal(await request('PATCH', '/example', moved))).toEqual(expected)
  const renamed = await request('PATCH', '/example', { label: 'Other' })
  expect(renamed.json().key).toEqual({ source: 'environment', last4: key.slice(-4) })
})

test('the same request twice writes once; with another key in it, it is refused', async () => {
  const { putKey, row } = await withProvider()
  const once = { 'idempotency-key': 'one' }
  const key = madeUpKey()
  const first = await putKey(key, {}, once)
  const sealed = row()?.keySealed
  const again = await putKey(key, {}, once)
  expect([again.statusCode, again.json()]).toEqual([200, first.json()])
  expect(row()?.keySealed).toBe(sealed)
  expect(refusal(await putKey(madeUpKey(), {}, once))).toEqual([409, 'idempotency_conflict'])
  expect(row()?.keySealed).toBe(sealed)
})

test('no receipt lets a guess at the key or the password be checked', async () => {
  const { db, request } = await withProvider()
  const app = Fastify()
  const plain = requestIdempotency(db)
  app.put(
    '/api/control/key',
    { preHandler: plain.preHandler, onSend: plain.onSend },
    async () => ({}),
  )
  const payload = { acceptReaders: ['lead'], key: madeUpKey(), password: PASSWORD }
  const headers = { 'x-score-client': 'web', 'idempotency-key': 'guess' }
  await request('PUT', '/example/key', payload, headers)
  await app.inject({ method: 'PUT', url: '/api/control/key', headers, payload })
  const guess = createHash('sha256')
    .update(JSON.stringify({ body: payload, method: 'PUT', query: {} }))
    .digest('hex')
  const matches = db.sqlite
    .prepare(
      'SELECT route, body_sha256 = ? AS found FROM request_receipts WHERE key = ? ORDER BY route',
    )
    .all(guess, 'guess')
  // The control shows that the guess is made the way a plain receipt is.
  expect(matches.map((row) => [row['route'], row['found']])).toEqual([
    ['/api/control/key', 1],
    ['/api/model-providers/example/key', 0],
  ])
})

test('a damaged key file: the key is unreadable, and can be added again once the file is replaced', async () => {
  const seal = () => sealer(loadSealingKey(dir))
  const first = await withProvider({ seal })
  await first.putKey(madeUpKey())
  const file = join(dir, 'sealing.key')
  writeFileSync(file, 'damaged')
  chmodSync(file, 0o600)
  const { db } = first
  const { request, putKey, keys, row } = await world({ db, seal })
  const shown = async () => (await request('GET', '')).json().items[0]
  expect(await shown()).toMatchObject({ key: null, keyProblem: 'unreadable' })
  const before = row()?.keySealed
  expect(refusal(await putKey(madeUpKey()))).toEqual([503, 'security_store_unavailable'])
  expect(row()?.keySealed).toBe(before)
  rmSync(file)
  expect(await shown()).toMatchObject({ key: null, keyProblem: 'unreadable' })
  const key = madeUpKey()
  expect((await putKey(key)).json()).toMatchObject({
    key: { last4: key.slice(-4) },
    keyProblem: null,
  })
  expect(keys.keyFor(row()!) === key).toBe(true)
})

test('two tabs at once: one key wins, and the last four characters are its own', async () => {
  const { db, putKey, keys, row } = await withProvider()
  const both = [madeUpKey(), madeUpKey()]
  const answers = await Promise.all(both.map((key) => putKey(key)))
  expect(answers.map((answer) => answer.statusCode)).toEqual([200, 200])
  const stored = keys.keyFor(row()!)
  expect(both.some((key) => key === stored)).toBe(true)
  const { key_last4 } = db.sqlite.prepare('SELECT key_last4 FROM model_providers').get()!
  expect(stored?.slice(-4) === key_last4).toBe(true)
})
