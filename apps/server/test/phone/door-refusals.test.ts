import { APP_ROOT } from '@score/contract'
import { once } from 'node:events'
import { connect, type AddressInfo } from 'node:net'
import { expect, test } from 'vitest'
import { buildAppApi } from '../../src/phone/api/app.ts'
import type { AppApiDeps } from '../../src/phone/api/context.ts'
import { linkPhone, withDoor } from './door-helpers.ts'
import type { MadeUpPhone } from './made-up-phone.ts'

// Whatever refuses a request at the door, Score, Fastify or Node, says it in the app's shape, without the path, and nothing keeps it.

const MARK = 'secret-name'
const JSON_TYPE = 'Content-Type: application/json\r\n'

/** Says these bytes as the phone, and reads until the other side ends. */
async function raw(phone: MadeUpPhone, words: string): Promise<string> {
  const socket = await phone.connect(phone.door!.port, phone.door!.key)
  let said = ''
  socket.on('data', (part) => (said += String(part)))
  socket.on('error', () => undefined)
  const over = new Promise((done) => socket.once('close', done))
  socket.write(words)
  await over
  return said
}
const ask = (method: string, path: string, more = '', body = '') =>
  `${method} ${path} HTTP/1.1\r\nHost: a\r\nx-score-app: 1\r\nConnection: close\r\n${more}\r\n${body}`

function check(name: string, said: string, status: number, code: string) {
  const [head, body] = said.split('\r\n\r\n') as [string, string]
  expect(head, name).toMatch(new RegExp(`^HTTP/1\\.1 ${status} `))
  expect(head.toLowerCase(), name).toContain('cache-control: no-store')
  expect(head.toLowerCase(), name).toContain('content-type: application/json')
  expect(said, name).not.toMatch(/FST_|statusCode|secret-name|%zz/)
  expect(JSON.parse(body.slice(body.indexOf('{'), body.lastIndexOf('}') + 1)), name).toEqual({
    error: { code, message: expect.stringMatching(/\.$/) },
  })
}

test('every refusal has the app’s shape, doesn’t repeat the path, and is kept nowhere', async () => {
  const { score } = await withDoor()
  const phone = await linkPhone(score)
  const tasks = `${APP_ROOT}/tasks`
  const long = `${MARK}${'a'.repeat(300)}`
  const cases: [string, string, number, string][] = [
    ['a broken sign in an id', ask('GET', `${tasks}/${MARK}%zz`), 400, 'bad_request'],
    ['a broken sign where no route is', ask('GET', `/${MARK}%zz`), 400, 'bad_request'],
    ['a broken sign, no route for the method', ask('PUT', `${tasks}/${MARK}%zz`), 400, 'bad_request'],
    ['too long an id', ask('GET', `${tasks}/${long}`), 400, 'bad_request'],
    ['too long an id in the middle', ask('POST', `${APP_ROOT}/waiting/approvals/${long}`), 400, 'bad_request'],
    ['no such route', ask('GET', `/${MARK}`), 404, 'not_found'],
    ['no such method', ask('DELETE', tasks), 404, 'not_found'],
    ['no such task', ask('GET', `${tasks}/${MARK}`), 404, 'not_found'],
    ['too old', `GET ${tasks}?${MARK} HTTP/1.1\r\nHost: a\r\nConnection: close\r\n\r\n`, 426, 'app_too_old'],
    ['a kind it doesn’t take', ask('POST', tasks, 'Content-Type: text/plain\r\nContent-Length: 2\r\n', 'ab'), 400, 'bad_request'],
    ['no kind at all', ask('POST', tasks, 'Content-Length: 2\r\n', 'ab'), 400, 'bad_request'],
    ['no JSON', ask('POST', tasks, `${JSON_TYPE}Content-Length: 2\r\n`, '{x'), 400, 'bad_request'],
    ['empty JSON', ask('POST', tasks, `${JSON_TYPE}Content-Length: 0\r\n`), 400, 'bad_request'],
    ['JSON that means harm', ask('POST', tasks, `${JSON_TYPE}Content-Length: 16\r\n`, '{"__proto__":{}}'), 400, 'bad_request'],
    ['JSON of another shape', ask('POST', tasks, `${JSON_TYPE}Content-Length: 2\r\n`, '{}'), 400, 'bad_request'],
    ['too large', ask('POST', tasks, `${JSON_TYPE}Content-Length: 200000\r\n`), 413, 'payload_too_large'],
    ['an unknown Expect', ask('GET', `/${MARK}`, 'Expect: a-cake\r\n'), 404, 'not_found'],
    ['no Host', `GET /${MARK} HTTP/1.1\r\nx-score-app: 1\r\nConnection: close\r\n\r\n`, 404, 'not_found'],
  ] // prettier-ignore
  for (const [name, words, status, code] of cases)
    check(name, await raw(phone, words), status, code)

  // What isn’t HTTP is answered by nobody, and neither are headers without end.
  for (const words of [`${MARK}\r\n\r\n`, ask('GET', tasks, `x-long: ${'a'.repeat(9000)}\r\n`)])
    expect(await raw(phone, words)).toBe('')

  // Something is wrong in Score itself.
  score.server.db.sqlite.exec("UPDATE phones SET settings = '{}'")
  check('Score’s own mistake', await raw(phone, ask('GET', `${APP_ROOT}/device`)), 500, 'internal')
  phone.leave()
}, 60_000)

test('one that comes while the door closes is told so in the same shape', async () => {
  let go = () => {}
  const held = new Promise<void>((done) => (go = done))
  const app = await buildAppApi({} as AppApiDeps, [(part) => void part.addHook('preClose', () => held)]) // prettier-ignore
  await new Promise<void>((done) => app.server.listen(0, '127.0.0.1', done))
  const { port } = app.server.address() as AddressInfo
  const closing = app.close()
  const socket = connect(port, '127.0.0.1')
  let said = ''
  socket.on('data', (part) => (said += String(part)))
  socket.write(ask('GET', `/${MARK}`))
  await once(socket, 'close')
  go()
  await closing
  check('closing', said, 503, 'closing')
}, 20_000)
