import { APP_ROOT } from '@score/contract'
import { connect, type TLSSocket } from 'node:tls'
import { expect, test } from 'vitest'
import { APP_ROUTES, doorRoutes } from '../../src/phone/api/routes.ts'
import { parseRouteTree } from '../helpers/route-tree.ts'
import { linkPhone, withDoor } from './door-helpers.ts'
import type { MadeUpPhone } from './made-up-phone.ts'

// The door serves the app's API and nothing else, asked by a phone that is linked: everybody else doesn't get as far.

/** Says these bytes as the phone, and reads until nothing more comes. */
function raw(phone: MadeUpPhone, words: string): Promise<string> {
  return new Promise((resolve) => {
    let said = ''
    const socket: TLSSocket = connect({
      ...{ host: '127.0.0.1', port: phone.door!.port, rejectUnauthorized: false },
      cert: phone.certificate,
      key: phone.tls.privateKey.export({ type: 'pkcs8', format: 'pem' }),
    })
    const quiet = setTimeout(() => socket.destroy(), 1500)
    socket.on('secureConnect', () => socket.write(words))
    socket.on('data', (part) => (said += part.toString('latin1')))
    socket.on('error', () => undefined)
    socket.on('close', () => (clearTimeout(quiet), resolve(said)))
  })
}

test('of all routes that Score has, none but the app’s own answers at the door', async () => {
  const { score } = await withDoor()
  const phone = await linkPhone(score)
  const all = parseRouteTree(score.server.app.printRoutes({ commonPrefix: false }))
  expect(all.length).toBeGreaterThan(300)
  expect(all.filter(({ path }) => path.startsWith('/app/'))).toEqual([])
  let asked = 0
  for (const { method, path } of all) {
    const url = path.replace(/::/g, ':').replace(/:[A-Za-z]\w*(?:\([^)]*\))?/g, 'x').replace('*', 'x') // prettier-ignore
    if (method === 'HEAD') continue
    const answers = [
      await phone.askAt(method, url),
      // The same under the app's own root.
      await phone.askAt(method, `${APP_ROOT}${url}`),
    ]
    for (const { status, json, headers } of answers) {
      expect(status, `${method} ${url}`).toBe(404)
      expect(json).toEqual({ error: { code: 'not_found', message: 'Couldn’t find that.' } })
      expect(headers['set-cookie']).toBeUndefined()
      expect(headers['access-control-allow-origin']).toBeUndefined()
    }
    asked += 1
  }
  expect(asked).toBeGreaterThan(300)
}, 60_000)

test('the app’s routes are exactly those of the list, and each of them is there', async () => {
  const { score } = await withDoor()
  const phone = await linkPhone(score)
  expect(doorRoutes.size).toBe(APP_ROUTES.length)
  for (const route of APP_ROUTES) {
    const [method, path] = route.split(' ') as [string, string]
    // One that ends the link, and one that never ends.
    if (route === 'DELETE /device' || route === 'GET /stream') continue
    const { json, status } = await phone.ask(method, path.replace(/:\w+/g, 'x'), method === 'GET' ? undefined : {}) // prettier-ignore
    if (status === 404) expect(json.error.message, route).not.toBe('Couldn’t find that.')
  }
})

test('no other method, path, host or trick of HTTP gets anything else', async () => {
  const { score } = await withDoor()
  const phone = await linkPhone(score)
  const head = 'x-score-app: 1\r\nConnection: close\r\n'
  const web = await score.request('GET', '/api/health')
  expect(web.statusCode).toBe(200)
  const nothing = [
    `HEAD ${APP_ROOT}/hello HTTP/1.1\r\nHost: a\r\n${head}\r\n`,
    `OPTIONS ${APP_ROOT}/hello HTTP/1.1\r\nHost: a\r\nOrigin: https://a.example\r\nAccess-Control-Request-Method: GET\r\n${head}\r\n`,
    `TRACE / HTTP/1.1\r\nHost: a\r\n${head}\r\n`,
    `GET / HTTP/1.1\r\nHost: a\r\n${head}\r\n`,
    `GET /api/health HTTP/1.1\r\nHost: 127.0.0.1:8740\r\n${head}\r\n`,
    `GET http://127.0.0.1:8740/api/health HTTP/1.1\r\nHost: 127.0.0.1:8740\r\n${head}\r\n`,
    `GET http://127.0.0.1:8740${APP_ROOT}/hello HTTP/1.1\r\nHost: 127.0.0.1:8740\r\n${head}\r\n`,
    `OPTIONS * HTTP/1.1\r\nHost: a\r\n${head}\r\n`,
    `GET ${APP_ROOT}/../../api/health HTTP/1.1\r\nHost: a\r\n${head}\r\n`,
    `GET ${APP_ROOT}/%2e%2e/%2e%2e/api/health HTTP/1.1\r\nHost: a\r\n${head}\r\n`,
    `GET /app//v1/hello HTTP/1.1\r\nHost: a\r\n${head}\r\n`,
    `GET /APP/V1/HELLO HTTP/1.1\r\nHost: a\r\n${head}\r\n`,
    `GET ${APP_ROOT}/hello/ HTTP/1.1\r\nHost: a\r\n${head}\r\n`,
    `GET /api/health HTTP/1.1\r\nHost: a\r\nX-HTTP-Method-Override: GET\r\nX-Original-URL: ${APP_ROOT}/hello\r\nX-Forwarded-For: 127.0.0.1\r\n${head}\r\n`,
    `CONNECT 127.0.0.1:8740 HTTP/1.1\r\nHost: 127.0.0.1:8740\r\n\r\n`,
    'PRI * HTTP/2.0\r\n\r\nSM\r\n\r\n',
    'GET / HTTP/0.9\r\n\r\n',
    // Two lengths, and a second request inside the first.
    `POST ${APP_ROOT}/files HTTP/1.1\r\nHost: a\r\nContent-Length: 5\r\nTransfer-Encoding: chunked\r\n${head}\r\n0\r\n\r\nGET /api/health HTTP/1.1\r\nHost: a\r\n\r\n`,
    `GET ${APP_ROOT}/hello HTTP/1.1\r\nHost: a\r\nX-Long: ${'a'.repeat(9000)}\r\n${head}\r\n`,
  ] // prettier-ignore
  for (const words of nothing) {
    const said = await raw(phone, words)
    const name = words.slice(0, 90)
    expect(said, name).not.toMatch(/HTTP\/1\.[01] (?:1|2|3)\d\d/)
    expect(said, name).not.toContain(web.body)
    expect(said, name).not.toMatch(/set-cookie|x-powered-by|\nserver:|fastify/i)
  }
  // An upgrade is no upgrade here: it is answered as the plain request that it also is, or not at all.
  const upgrade = await raw(phone, `GET ${APP_ROOT}/hello HTTP/1.1\r\nHost: a\r\nx-score-app: 1\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: AAAAAAAAAAAAAAAAAAAAAA==\r\n\r\n`) // prettier-ignore
  expect(upgrade).not.toMatch(/ 101 /)
  // The Host decides nothing.
  for (const host of ['a', '127.0.0.1:8740', 'evil.example', ''])
    expect(await raw(phone, `GET ${APP_ROOT}/hello HTTP/1.1\r\nHost: ${host}\r\n${head}\r\n`)).toMatch(/^HTTP\/1\.1 200 /) // prettier-ignore
}, 60_000)

test('an app that is too old is told so in plain words by every route, and nothing else happens', async () => {
  const { score } = await withDoor()
  const phone = await linkPhone(score)
  for (const headers of [{ 'x-score-app': '0' }, { 'x-score-app': 'x' }, { 'x-score-app': '' }]) {
    const told = await phone.ask('GET', '/hello', undefined, headers)
    expect(told.json).toMatchObject({ api: 1, oldestApp: 1, update: expect.stringMatching(/^This app is too old for your Score\. Update the app/) }) // prettier-ignore
    const refused = await phone.ask('GET', '/chats', undefined, headers)
    expect(refused.status).toBe(426)
    expect(refused.json.error).toEqual({ code: 'app_too_old', message: told.json.update })
  }
  expect((await phone.good('GET', '/hello')).update).toBeNull()
})
