import type { SearxngTest, WebSearchSetting } from '@score/contract'
import { expect, test } from 'vitest'
import { PASSWORD, start, stop, type Joined } from '../score/join-helpers.ts'
import { withPassword } from '../score/r6-helpers.ts'

// The two search services in the setting "Web search" (RT.R3-14, contract section 24): what they need, and who may change it.

const URL = '/api/settings/web-search'
const KEY = 'tvly-made-up-key-of-nobody'
const good = { key: KEY, password: PASSWORD, acceptReaders: [] }
const read = (joined: Joined) => joined.api<WebSearchSetting>('GET', URL)

test('a key goes in once behind the password, is never shown again, and turns nothing on', async () => {
  const joined = await start()
  await withPassword(joined)
  const put = (body: object) => joined.request('PUT', `${URL}/tavily/key`, body)
  expect((await read(joined)).services.tavily).toMatchObject({ last4: null, keyLost: false })
  expect((await joined.request('PUT', URL, { use: 'service', service: 'tavily' })).statusCode).toBe(
    422,
  )
  for (const [body, status, code] of [
    [{ ...good, password: 'another' }, 403, 'wrong_password'],
    [{ ...good, acceptReaders: ['somebody'] }, 409, 'readers_changed'],
    [{ ...good, key: 'https://api.tavily.com/x' }, 400, 'bad_request'],
    [{ ...good, key: 'has a space in the middle' }, 400, 'bad_request'],
    [{ key: KEY, acceptReaders: [] }, 400, 'bad_request'],
  ] as const) {
    const answer = await put(body)
    expect([answer.statusCode, answer.json().error.code]).toEqual([status, code])
    expect((await read(joined)).services.tavily.last4).toBeNull()
  }
  const saved = await put(good)
  expect(saved.json()).toMatchObject({
    ...{ choice: { use: 'auto' }, now: null },
    services: { tavily: { last4: 'body', keyLost: false } },
  })
  expect(saved.headers['cache-control']).toBe('no-store')

  const chosen = await joined.request('PUT', URL, { use: 'service', service: 'tavily' })
  expect(chosen.json()).toMatchObject({
    now: { id: 'tavily', label: 'Tavily' },
    model: null,
  })
  expect(chosen.json().now.cost).toBe(
    'About 0.8 cents for each search, after 1,000 free ones each month (price of 24 December 2026).',
  )
  const { sqlite } = joined.server.db
  const everything = ['search_services', 'meta', 'request_receipts']
    .map((table) => JSON.stringify(sqlite.prepare(`SELECT * FROM ${table}`).all()))
    .join('')
  for (const text of [saved.body, chosen.body, everything, joined.log.join('')])
    expect(text).not.toContain(KEY)

  // After a new start it still opens, and nobody else's sealed text does.
  const { home } = joined
  await stop(joined)
  const again = await start(home)
  expect((await read(again)).now?.id).toBe('tavily')
  again.server.db.sqlite.exec("UPDATE search_services SET key_sealed = 'v1.a.b.c'")
  expect(await read(again)).toMatchObject({
    ...{ choice: { use: 'service', service: 'tavily' }, now: null },
    services: { tavily: { last4: null, keyLost: true } },
  })

  const remove = (password: string) => again.request('DELETE', `${URL}/tavily/key`, { password })
  expect((await remove('another')).statusCode).toBe(403)
  expect((await remove(PASSWORD)).json().services.tavily).toMatchObject({ keyLost: false })
})

test('an address: http only at home, one spelling, and Test says what is wrong there', async () => {
  const joined = await start()
  const put = (address: string, local = true) =>
    joined.request('PUT', `${URL}/searxng`, { address, local })
  const ask = () => joined.request('POST', `${URL}/searxng/test`)
  expect((await ask()).statusCode).toBe(422)
  for (const [address, local] of [
    ['http://search.example', false],
    ['https://192.168.1.9', false],
    ['http://169.254.169.254', true],
    ['http://metadata.google.internal', true],
    ['http://me:secret@search.lan', true],
    ['http://search.lan/?q=x', true],
    ['ftp://search.lan', true],
  ] as const)
    expect([address, (await put(address, local)).statusCode]).toEqual([address, 422])
  expect((await read(joined)).services.searxng.address).toBeNull()

  expect((await put('HTTP://Search.LAN:8888/find/')).json()).toMatchObject({
    ...{ choice: { use: 'auto' }, now: null },
    services: { searxng: { address: 'http://search.lan:8888/find', local: true } },
  })
  for (const [address, result] of [
    ['http://localhost:8888', 'works'],
    ['http://no-answer.lan', 'no_answer'],
    ['http://json-off.lan', 'json_off'],
    ['http://other.lan', 'not_searxng'],
  ] as const) {
    await put(address)
    expect((await ask()).json()).toEqual({ result } satisfies SearxngTest)
  }
  const chosen = await joined.request('PUT', URL, { use: 'service', service: 'searxng' })
  expect(chosen.json().now).toEqual({
    ...{ id: 'searxng', label: 'SearXNG on your own server', cost: 'A search there is free.' },
  })
  // Gone, it is off, and says so; nothing else takes its place.
  const gone = await joined.request('DELETE', `${URL}/searxng`)
  expect(gone.json()).toMatchObject({ choice: { use: 'service' }, now: null })
})

test('only a paired browser changes or asks anything', async () => {
  const joined = await start()
  for (const [method, path] of [
    ['PUT', '/tavily/key'],
    ['DELETE', '/tavily/key'],
    ['PUT', '/searxng'],
    ['DELETE', '/searxng'],
    ['POST', '/searxng/test'],
  ] as const) {
    const answer = await joined.server.app.inject({
      ...{ method, url: `${URL}${path}`, headers: { 'x-score-client': 'web' }, payload: {} },
    })
    expect([path, answer.statusCode]).toEqual([path, 401])
  }
})
