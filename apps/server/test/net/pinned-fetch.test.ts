import { expect, test } from 'vitest'
import { guardedFetch, GuardedFetchError } from '../../src/net/guarded-fetch.ts'
import { pinnedFetch } from '../../src/net/pinned-fetch.ts'
import { createProvider } from '../../src/runtimes/score/providers/create.ts'
import { keysWith, rowOf } from '../score/providers/shared.ts'
import { fakeNet, page, redirect } from './pinned-helpers.ts'

// The way to a model server of this network: the address that was checked is the one that is connected to (design 5.4).

const ORIGIN = 'http://models.lan:11434'
const on = (net: ReturnType<typeof fakeNet>['net'], maxBytes = 1000) =>
  guardedFetch(
    { origin: ORIGIN, maxBytes, firstByteMs: 5000, idleMs: 5000 },
    pinnedFetch({ origin: ORIGIN, maxBytes }, net),
  )
const codeOf = (work: Promise<unknown>) =>
  work.then(
    () => 'answered',
    (error: unknown) => (error instanceof GuardedFetchError ? error.code : String(error)),
  )

test('one lookup, one connection to the address it gave, and the request as it was meant', async () => {
  const fake = fakeNet({ names: { 'models.lan': [['192.168.1.9'], ['169.254.169.254']] } })
  const answer = await on(fake.net)(`${ORIGIN}/v1/models?x=1`, {
    method: 'POST',
    headers: { authorization: 'Bearer made-up', host: 'elsewhere.example' },
    body: '{"a":1}',
  })
  expect([answer.status, await answer.text()]).toEqual([200, 'hello'])
  expect(fake.lookups).toEqual(['models.lan'])
  expect(fake.connects).toEqual([{ address: '192.168.1.9', port: 11434 }])
  const { sent } = fake.sockets[0]!
  expect(sent).toMatch(/^POST \/v1\/models\?x=1 HTTP\/1\.1\r\n/)
  expect(sent).toContain('Bearer made-up')
  expect(sent).toContain('host: models.lan:11434')
  expect(sent).not.toContain('elsewhere.example')
  expect(sent.endsWith('{"a":1}')).toBe(true)
})

test.each([
  ['the addresses of a cloud machine’s credentials', ['169.254.169.254']],
  ['one of several', ['192.168.1.9', '169.254.169.254']],
  ['no address', []],
])('refused before anything is sent: %s', async (_, addresses) => {
  const fake = fakeNet({ names: { 'models.lan': [addresses] } })
  expect(await codeOf(on(fake.net)(`${ORIGIN}/v1/models`))).toBe('unreached')
  expect(fake.connects).toEqual([])
})

test('what broke before the connection stood says so, and what broke after it does not', async () => {
  const names = { 'models.lan': [['192.168.1.9']] }
  const closed = fakeNet({ names, connect: () => Promise.reject(new Error('refused')) })
  expect(await codeOf(on(closed.net)(ORIGIN))).toBe('unreached')
  const cut = fakeNet({ names, answer: (_, socket) => socket.destroy() })
  expect(await codeOf(on(cut.net)(ORIGIN))).toBe('network')
  const moved = fakeNet({ names, answer: redirect('http://192.168.1.1/') })
  expect(await codeOf(on(moved.net)(ORIGIN))).toBe('redirected')
  expect(moved.connects).toHaveLength(1)
  const long = fakeNet({ names, answer: page('x'.repeat(2000)) })
  const reading = on(long.net)(ORIGIN).then((answer) => answer.text())
  expect(await codeOf(reading)).not.toBe('answered')
})

test('a stop comes back as the caller’s own reason', async () => {
  const names = { 'models.lan': [['192.168.1.9']] }
  const silent = fakeNet({ names, answer: () => undefined })
  const stop = new AbortController()
  const asking = on(silent.net)(ORIGIN, { signal: stop.signal })
  setTimeout(() => stop.abort(new Error('mine')), 5)
  await expect(asking).rejects.toThrow('mine')
})

test('a provider marked as local goes this way', async () => {
  const fake = fakeNet({ names: { 'models.lan': [['192.168.1.9']] }, answer: page('{}') })
  const kind = 'openai-compatible'
  const row = rowOf(kind, { baseUrl: `${ORIGIN}/v1`, origin: ORIGIN, local: true })
  const provider = createProvider(row, { keys: keysWith('made-up'), net: fake.net })
  await provider.listModels(new AbortController().signal).catch(() => undefined)
  expect(fake.connects).toEqual([{ address: '192.168.1.9', port: 11434 }])
})
