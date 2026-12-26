import type { Devices } from '@score/contract'
import { createServer } from 'node:net'
import { DatabaseSync } from 'node:sqlite'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { PASSWORD, rowsOf, start, stop } from '../score/join-helpers.ts'
import { withPassword } from '../score/r6-helpers.ts'
import { devicesOf, freePort, linkPhone, ROOT, withDoor } from './door-helpers.ts'
import { MadeUpPhone, over } from './made-up-phone.ts'
import { speakPlain } from './listener-helpers.ts'

const isOpen = (port: number) =>
  new Promise<boolean>((resolve) => {
    const server = createServer()
    server.once('error', () => resolve(true))
    server.listen(port, '127.0.0.1', () => server.close(() => resolve(false)))
  })

test('Score never listens there before a person switched it on, also not after a new start', async () => {
  const score = await start()
  await withPassword(score)
  const port = await freePort()
  await score.api('PUT', `${ROOT}/address`, { port, outside: null, password: PASSWORD })
  expect((await devicesOf(score)).door).toMatchObject({ on: false, open: false, trouble: null, outside: null }) // prettier-ignore
  expect(rowsOf(score, 'SELECT certificate, key_sealed FROM phone_door')).toEqual([{ certificate: null, key_sealed: null }]) // prettier-ignore
  await score.server.app.phoneDoor!.start()
  expect(await isOpen(port)).toBe(false)
  await stop(score)
  const again = await start(score.home)
  await again.server.app.phoneDoor!.start()
  expect(await isOpen(port)).toBe(false)
  expect((await devicesOf(again)).door).toMatchObject({ on: false, open: false, port })
})

test('it opens with the password only, and one press shuts it and ends every connection', async () => {
  const { score, port } = await withDoor()
  await score.api('PUT', `${ROOT}/door`, { on: false })
  for (const body of [{ on: true }, { on: true, password: 'wrong-password' }]) {
    const { statusCode } = await score.request('PUT', `${ROOT}/door`, body)
    expect(statusCode).toBeGreaterThanOrEqual(400)
    expect(await isOpen(port)).toBe(false)
  }
  await score.api('PUT', `${ROOT}/door`, { on: true, password: PASSWORD })
  const phone = await linkPhone(score)
  const socket = await phone.connect(phone.door!.port, phone.door!.key)
  const silent = speakPlain(port, null)
  await expect.poll(async () => (await devicesOf(score)).phones[0]?.here).toBe(true)
  const from = performance.now()
  const { door } = await score.api<Devices>('PUT', `${ROOT}/door`, { on: false })
  expect(door).toMatchObject({ on: false, open: false })
  await expect.poll(() => socket.destroyed).toBe(true)
  await silent
  expect(performance.now() - from).toBeLessThan(2000)
  expect(await isOpen(port)).toBe(false)
  await expect(phone.ask('GET', '/hello')).rejects.toThrow()
  // The phone stays linked, and is let in again when the door is open.
  await score.api('PUT', `${ROOT}/door`, { on: true, password: PASSWORD })
  expect((await phone.ask('GET', '/hello')).status).toBe(200)
})

test('what a person shut stays shut after a new start, though Score has its key', async () => {
  const { score, port } = await withDoor()
  await score.api('PUT', `${ROOT}/door`, { on: false })
  await score.server.app.phoneDoor!.start()
  expect(await isOpen(port)).toBe(false)
  await stop(score)
  const again = await start(score.home)
  await again.server.app.phoneDoor!.start()
  expect(await isOpen(port)).toBe(false)
  expect((await devicesOf(again)).door).toMatchObject({ on: false, open: false, trouble: null })
})

test('what was open is open again after a new start, with the same key, and the phone goes on', async () => {
  const { score } = await withDoor()
  const phone = await linkPhone(score)
  await stop(score)
  await expect(phone.ask('GET', '/hello')).rejects.toThrow()
  const again = await start(score.home)
  await expect.poll(async () => (await devicesOf(again)).door.open).toBe(true)
  expect((await phone.ask('GET', '/hello')).json.phone.id).toBe(phone.id)
})

test('when the port is taken Score goes on, says so, and opens as soon as it is free', async () => {
  const score = await start()
  await withPassword(score)
  const other = createServer()
  await new Promise<void>((done) => other.listen(0, '127.0.0.1', done))
  const { port } = other.address() as { port: number }
  await score.api('PUT', `${ROOT}/address`, { port, outside: null, password: PASSWORD })
  const { door } = await score.api<Devices>('PUT', `${ROOT}/door`, { on: true, password: PASSWORD })
  expect(door).toMatchObject({ on: true, open: false, trouble: 'port_taken' })
  expect((await score.request('GET', '/api/health')).statusCode).toBe(200)
  await new Promise((done) => other.close(done))
  await score.server.app.phoneDoor!.start()
  expect((await devicesOf(score)).door).toMatchObject({ on: true, open: true, trouble: null })
})

test('a key that this computer can’t open is said, nothing listens, and starting anew takes every phone off', async () => {
  const { score, port } = await withDoor()
  const phone = await linkPhone(score)
  await stop(score)
  const sqlite = new DatabaseSync(join(score.home, 'score.db'))
  sqlite.exec("UPDATE phone_door SET key_sealed = 'v1.AAAA.AAAA.AAAA'")
  sqlite.close()
  const again = await start(score.home)
  await again.server.app.phoneDoor!.start()
  const lost = await devicesOf(again)
  expect(lost.door).toMatchObject({ on: true, open: false, trouble: 'key_lost' })
  expect(await isOpen(port)).toBe(false)
  expect((await again.request('PUT', `${ROOT}/door`, { on: true, password: PASSWORD })).statusCode).toBe(409) // prettier-ignore
  expect((await again.request('POST', `${ROOT}/renew`, { password: 'wrong-password' })).statusCode).toBeGreaterThanOrEqual(400) // prettier-ignore
  expect((await devicesOf(again)).phones).toHaveLength(1)
  const anew = await again.api<Devices>('POST', `${ROOT}/renew`, { password: PASSWORD })
  expect(anew).toMatchObject({ door: { on: false, trouble: null }, phones: [] })
  await again.api('PUT', `${ROOT}/door`, { on: true, password: PASSWORD })
  await expect(phone.ask('GET', '/hello')).rejects.toThrow('This isn’t my Score')
})

test('the port is never one of Score’s, and it changes only while the door is shut', async () => {
  const { score } = await withDoor()
  const address = { port: await freePort(), outside: null, password: PASSWORD }
  expect((await score.request('PUT', `${ROOT}/address`, address)).statusCode).toBe(409)
  await score.api('PUT', `${ROOT}/door`, { on: false })
  for (const port of [8740, 8741, 8750, 8795, 80, 443, 1023, 65_536])
    expect((await score.request('PUT', `${ROOT}/address`, { ...address, port })).statusCode, String(port)).toBe(400) // prettier-ignore
  for (const host of ['http://a.example', 'a b.example', 'a.example:80', '-a.example', 'localhost', '', '[::1]', 'a.example/x']) // prettier-ignore
    expect((await score.request('PUT', `${ROOT}/address`, { ...address, outside: { host, port: 1 } })).statusCode, host).toBe(400) // prettier-ignore
  expect((await score.request('PUT', `${ROOT}/address`, { ...address, password: 'wrong-password' })).statusCode).toBeGreaterThanOrEqual(400) // prettier-ignore
  await score.api('PUT', `${ROOT}/address`, address)
})

test('removing a phone ends its open connection, and it is a stranger from then on', async () => {
  const { score } = await withDoor()
  const [one, two] = [await linkPhone(score, new MadeUpPhone('One')), await linkPhone(score, new MadeUpPhone('Two'))] // prettier-ignore
  const socket = await one.connect(one.door!.port, one.door!.key)
  // It is let in only when the server has its key too: an answer shows that.
  expect((await over(socket, 'GET', '/app/v1/hello')).status).toBe(200)
  const { phones } = await devicesOf(score)
  expect(phones.map(({ name, lastPlace, approves }) => ({ name, lastPlace, approves }))).toEqual([
    { name: 'One', lastPlace: 'home', approves: true },
    { name: 'Two', lastPlace: 'home', approves: true },
  ])
  const left = await score.api<Devices>('DELETE', `${ROOT}/phones/${one.id}`)
  expect(left.phones.map(({ name }) => name)).toEqual(['Two'])
  await expect.poll(() => socket.destroyed).toBe(true)
  await expect(one.ask('GET', '/hello')).rejects.toThrow()
  expect((await two.ask('GET', '/hello')).status).toBe(200)
  // The phone can go by itself too.
  expect((await two.ask('DELETE', '/device')).status).toBe(204)
  await expect(two.ask('GET', '/hello')).rejects.toThrow()
  expect((await devicesOf(score)).phones).toEqual([])
})

test('nobody but a paired browser reads or changes anything here', async () => {
  const { score } = await withDoor()
  const tries = [
    ['GET', ROOT], ['PUT', `${ROOT}/door`], ['PUT', `${ROOT}/address`], ['POST', `${ROOT}/renew`],
    ['DELETE', `${ROOT}/phones/5b1f3b46-55de-4a53-8d0a-2f0f7c0f9a77`], ['POST', `${ROOT}/link`],
    ['POST', `${ROOT}/link/confirm`], ['DELETE', `${ROOT}/link`],
  ] as const // prettier-ignore
  for (const [method, url] of tries) {
    const answer = await score.server.app.inject({
      ...{ method, url, headers: { 'x-score-client': 'web' } },
      ...(method === 'GET' ? {} : { payload: { on: false, password: PASSWORD } }),
    })
    expect(answer.statusCode, `${method} ${url}`).toBe(401)
  }
  expect((await devicesOf(score)).door.open).toBe(true)
})

test('neither the key, nor the secret of a QR code, nor anything of a stranger is in the log or in the database', async () => {
  const { score, port } = await withDoor()
  const phone = new MadeUpPhone()
  const { code } = await score.api<{ code: string }>('POST', `${ROOT}/link`, { password: PASSWORD })
  const { secret } = JSON.parse(code) as { secret: string }
  await phone.link(code)
  for (let n = 0; n < 60; n++) await speakPlain(port, 'GET /made-up-words-of-a-stranger HTTP/1.1\r\n\r\n') // prettier-ignore
  const [row] = rowsOf(score, 'SELECT certificate, key_sealed FROM phone_door')
  expect(String(row!['key_sealed'])).toMatch(/^v1\./)
  await stop(score)
  const log = score.log.join('\n')
  expect(log).not.toContain('made-up-words-of-a-stranger')
  expect(log).not.toContain('127.0.0.1:' + String(port))
  expect(log.match(/Many connections without a known key/g) ?? []).toHaveLength(1)
  // The door that it is about, not the one that Score begins with.
  expect(log).toContain(`"port":${port}`)
  const sqlite = new DatabaseSync(join(score.home, 'score.db'), { readOnly: true })
  const tables = sqlite.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE '%fts%'").all() // prettier-ignore
  const all = tables.map(({ name }) => JSON.stringify(sqlite.prepare(`SELECT * FROM "${String(name)}"`).all())).join() // prettier-ignore
  sqlite.close()
  for (const text of [log, all]) {
    expect(text).not.toContain(secret)
    expect(text).not.toContain('PRIVATE KEY')
  }
  expect(all).toContain('BEGIN CERTIFICATE')
})
