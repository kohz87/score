import type { Devices, PhoneLinkCode } from '@score/contract'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { expect, test } from 'vitest'
import {
  ask,
  freePort,
  HOME,
  NAMED,
  OTHER,
  pairAt,
  pairHere,
  scoreWithDoor,
  web,
} from '../network-door-helpers.ts'
import { MadeUpPhone } from './made-up-phone.ts'

const ROOT = '/api/settings/devices'
const password = 'made-up password'

// Decision 283.
test('a phone is linked at a home address of the network door, only from the browser that began it', async () => {
  const { app, port, home } = await scoreWithDoor([HOME, OTHER, NAMED])
  const first = await app.inject({
    ...{ method: 'PUT', url: '/api/session/security/password', payload: { password } },
    headers: { 'x-score-client': 'web', cookie: await pairHere(app) },
  })
  expect(first.statusCode).toBe(204)
  const browser = async (host: string) => {
    const headers = { ...web(host, port), cookie: await pairAt(app, host, port) }
    return (method: string, path = '', body?: unknown, key?: string) =>
      ask(host, port, ROOT + path, {
        ...{ method, body },
        headers: { ...headers, ...(key ? { 'idempotency-key': key } : {}) },
      })
  }
  const mine = await browser(HOME)
  const others = [await browser(HOME), await browser(OTHER)]
  const named = await browser(NAMED)
  const read = async (who: typeof mine) => JSON.parse((await who('GET')).body) as Devices

  const address = { port: await freePort(), outside: null, password }
  expect((await mine('PUT', '/address', address, 'k1')).status).toBe(200)
  expect((await mine('PUT', '/door', { on: true, password: 'wrong password' })).status).toBe(403)
  expect((await mine('PUT', '/door', { on: true, password }, 'k2')).status).toBe(200)
  expect((await mine('POST', '/link', { password: 'wrong password' })).status).toBe(403)

  const answer = await mine('POST', '/link', { password }, 'k3')
  expect(answer.status).toBe(200)
  expect(answer.headers['cache-control']).toBe('no-store')
  const { id, code } = JSON.parse(answer.body) as PhoneLinkCode
  const phone = new MadeUpPhone()
  const linking = await phone.link(code)
  const yes = { id, number: linking.number }
  for (const who of others) {
    expect((await read(who)).link).toBeNull()
    expect((await who('POST', '/link/confirm', yes)).status).toBe(409)
    await who('DELETE', '/link')
  }
  expect((await named('POST', '/link/confirm', yes)).status).toBe(403)
  expect((await read(mine)).link?.asks).toEqual({ name: phone.name, number: linking.number })
  expect((await mine('POST', '/link/confirm', yes, 'k4')).status).toBe(200)
  expect(await linking.state()).toBe('linked')
  linking.end()
  expect((await phone.good('GET', '/device')).id).toBe((await read(mine)).phones[0]!.id)
  phone.leave()

  const db = new DatabaseSync(join(home, 'score.db'), { readOnly: true })
  const kept = JSON.stringify(db.prepare('SELECT * FROM request_receipts').all())
  db.close()
  expect(kept).toContain('k4')
  for (const word of ['k3', password, (JSON.parse(code) as { secret: string }).secret])
    expect(kept).not.toContain(word)
}, 60_000)
