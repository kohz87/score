import { APP_ROOT } from '@score/contract'
import type { TLSSocket } from 'node:tls'
import { expect, test } from 'vitest'
import { buildAppApi } from '../../src/phone/api/app.ts'
import type { AppApiDeps, Part } from '../../src/phone/api/context.ts'
import { linkPhone, withDoor } from './door-helpers.ts'

// Rules of the app's API that nothing noticed when they were taken away (review of A0).

test('a route that isn’t on the list can’t be added, whatever it is', async () => {
  const none = {} as AppApiDeps
  const ways: Part[] = [
    (app) => app.get('/settings', () => ''),
    (app) => app.delete('/chats/:chatId', () => ''),
    (app) => app.route({ method: ['GET', 'PATCH'], url: '/device', handler: () => '' }),
    (app) => app.all('/hello', () => ''),
  ]
  for (const way of ways) await expect(buildAppApi(none, [way])).rejects.toThrow('isn’t a route')
  await (await buildAppApi(none, [(app) => void app.get('/hello', () => '')])).close()
})

test('three files at once and no more: each is held in memory', async () => {
  const { score } = await withDoor()
  const phone = await linkPhone(score)
  const open = new Map<TLSSocket, string>()
  for (let n = 0; n < 4; n++) {
    const socket = await phone.connect(phone.door!.port, phone.door!.key)
    open.set(socket, '')
    socket.on('error', () => undefined)
    socket.on('data', (part) => open.set(socket, open.get(socket)! + String(part)))
    // Half of what it promises, so that it stays under way.
    socket.write(`POST ${APP_ROOT}/files?name=a.txt HTTP/1.1\r\nHost: score\r\nX-Score-App: 1\r\nContent-Type: application/octet-stream\r\nContent-Length: 10\r\n\r\n12345`) // prettier-ignore
  }
  const answers = () => [...open.values()].filter((said) => said !== '')
  await expect.poll(() => answers().length).toBe(1)
  expect(answers()[0]).toMatch(/^HTTP\/1\.1 429 [^]*"busy"/)
  const another = () => phone.ask('POST', '/files?name=b.txt', Buffer.from('Some words'))
  expect((await another()).status).toBe(429)
  // A place is free again when one ends, also one that broke off.
  ;[...open].find(([, said]) => said === '')![0].destroy()
  await expect.poll(async () => (await another()).status).toBe(200)
  for (const socket of open.keys()) socket.destroy()
  phone.leave()
})

test('what Score itself has wrong is told as that and logged, and isn’t blamed on the phone', async () => {
  const { score } = await withDoor()
  const phone = await linkPhone(score)
  score.server.db.sqlite.exec("UPDATE phones SET settings = '{}'")
  const { status, json } = await phone.ask('GET', '/device')
  expect([status, json.error.code]).toEqual([500, 'internal'])
  expect(score.log.join('\n')).toContain('The door for phones failed')
  phone.leave()
})
