import type { Devices } from '@score/contract'
import { createServer, connect as connectTcp, type AddressInfo } from 'node:net'
import { createServer as createTlsServer } from 'node:tls'
import { expect, test } from 'vitest'
import { newIdentity } from '../../src/phone/certificate.ts'
import { LINK_MS, openLinking, TRIES } from '../../src/phone/linking.ts'
import { PASSWORD, rowsOf, start } from '../score/join-helpers.ts'
import { withPassword } from '../score/r6-helpers.ts'
import { phoneProof } from '../../src/phone/proofs.ts'
import { beginLink, devicesOf, linkPhone, ROOT, withDoor } from './door-helpers.ts'
import { speak } from './listener-helpers.ts'
import { MadeUpPhone, over, portOf } from './made-up-phone.ts'

const phonesOf = async (score: Parameters<typeof devicesOf>[0]) =>
  (await devicesOf(score)).phones.map(({ name }) => name)

/** Only the linking, with a clock of its own. */
async function alone(place: 'home' | 'outside' = 'home') {
  let now = Date.now()
  let isOver = false
  const session = await openLinking({
    ...{
      owner: 'page',
      host: '127.0.0.1',
      identity: newIdentity(),
      clock: () => now,
      placeOf: () => place,
    },
    at: { home: ['127.0.0.1'], door: { home: ['127.0.0.1:1'], outside: null } },
    onOver: () => void (isOver = true),
  })
  return {
    ...{ session, text: JSON.stringify(session.code) },
    pass: (ms: number) => void (now += ms),
    isOver: () => isOver,
  }
}

test('without the person’s yes there is no link, whatever the phone does', async () => {
  const { score } = await withDoor()
  const { code } = await beginLink(score)
  const phone = new MadeUpPhone()
  const linking = await phone.link(code)
  expect(await linking.state()).toBe('asks')
  await expect(phone.ask('GET', '/hello')).rejects.toThrow()
  expect(await phonesOf(score)).toEqual([])
  await score.api('DELETE', `${ROOT}/link`)
  await expect(linking.state()).rejects.toThrow()
  expect(await phonesOf(score)).toEqual([])
  expect(rowsOf(score, 'SELECT * FROM phones')).toEqual([])
})

test('the yes is for the phone with this number, from the page that shows it, and once', async () => {
  const { score } = await withDoor()
  const { code, id } = await beginLink(score)
  const phone = new MadeUpPhone()
  const { number } = await phone.link(code)
  const other = number === '111 111' ? '222 222' : '111 111'
  const confirm = `${ROOT}/link/confirm`
  expect((await score.request('POST', confirm, { id, number: other })).statusCode).toBe(409)
  expect((await score.request('POST', confirm, { id: phone.id || '5b1f3b46-55de-4a53-8d0a-2f0f7c0f9a77', number })).statusCode).toBe(409) // prettier-ignore
  // Another browser that is paired sees nothing of it and can't say yes.
  const paired = await score.server.app.inject({
    ...{ method: 'POST', url: '/api/session/pair', headers: { 'x-score-client': 'web' } },
    payload: { token: score.server.app.pairing.createToken() },
  })
  const headers = { 'x-score-client': 'web', cookie: String(paired.headers['set-cookie']).split(';')[0]! } // prettier-ignore
  const seen = await score.server.app.inject({ method: 'GET', url: ROOT, headers })
  expect(seen.json<Devices>().link).toBeNull()
  const yes = { method: 'POST', url: confirm, headers, payload: { id, number } } as const
  expect((await score.server.app.inject(yes)).statusCode).toBe(409)
  expect(await phonesOf(score)).toEqual([])
  await score.api('POST', confirm, { id, number })
  expect(await phonesOf(score)).toEqual([phone.name])
  expect((await score.request('POST', confirm, { id, number })).statusCode).toBe(409)
})

test('the code takes the password, and it isn’t told a second time', async () => {
  const { score } = await withDoor()
  for (const body of [{}, { password: 'wrong-password' }])
    expect((await score.request('POST', `${ROOT}/link`, body)).statusCode).toBeGreaterThanOrEqual(400) // prettier-ignore
  const begun = await score.request(
    'POST',
    `${ROOT}/link`,
    { password: PASSWORD },
    'a-key-of-my-own',
  )
  expect(begun.headers['cache-control']).toBe('no-store')
  const { code } = begun.json<{ code: string }>()
  const { secret, key, link } = JSON.parse(code) as Record<string, string>
  expect(Buffer.from(secret!, 'base64url')).toHaveLength(32)
  expect(Buffer.from(key!, 'base64url')).toHaveLength(32)
  expect(link).toHaveLength(1)
  expect(JSON.stringify(await devicesOf(score))).not.toContain(secret)
  const again = await score.request(
    'POST',
    `${ROOT}/link`,
    { password: PASSWORD },
    'a-key-of-my-own',
  )
  expect(again.json<{ code: string }>().code).not.toContain(secret)
  // The first code ended with the second.
  await expect(new MadeUpPhone().link(code)).rejects.toThrow()
})

test('it is possible only while the door is open, and ends with it', async () => {
  const score = await start()
  await withPassword(score)
  expect((await score.request('POST', `${ROOT}/link`, { password: PASSWORD })).statusCode).toBe(409)
  const { score: open } = await withDoor(score)
  const { code } = await beginLink(open)
  await open.api('PUT', `${ROOT}/door`, { on: false })
  await expect(new MadeUpPhone().link(code)).rejects.toThrow()
})

test('one code links one phone: whoever comes second is refused, also when the first isn’t confirmed', async () => {
  const { session, text } = await alone()
  const one = await new MadeUpPhone('One').link(text)
  await expect(new MadeUpPhone('Two').link(text)).rejects.toThrow()
  expect(session.look()?.asks).toEqual({ name: 'One', number: one.number })
  await session.close()
})
test('the phone that asks can’t change what the person reads', async () => {
  const { session, text } = await alone()
  const phone = new MadeUpPhone('One')
  const one = await phone.link(text)
  // The same again, because its connection broke: the same answer. The secret is right each time.
  expect((await phone.link(text)).number).toBe(one.number)
  Object.assign(phone, { name: 'Your own phone' })
  await expect(phone.link(text)).rejects.toThrow()
  expect(session.look()?.asks).toEqual({ name: 'One', number: one.number })
  await session.close()
})
test('only in the home network: from outside nobody gets an answer, with the code either', async () => {
  const { session, text } = await alone('outside')
  await expect(new MadeUpPhone().link(text)).rejects.toThrow()
  expect(session.look()?.asks).toBeNull()
  await session.close()
})
test('two at the very same moment: one of them asks', async () => {
  const { session, text } = await alone()
  const phones = Array.from({ length: 3 }, (_, n) => new MadeUpPhone(`P${n}`))
  const all = await Promise.allSettled(phones.map((phone) => phone.link(text)))
  const through = all.flatMap((one) => (one.status === 'fulfilled' ? [one.value.number] : []))
  expect(through).toHaveLength(1)
  expect(session.look()?.asks?.number).toBe(through[0])
  await session.close()
})

test('who doesn’t know the secret gets nothing, and after a few tries the code is worthless', async () => {
  const { session, text, isOver } = await alone()
  const wrong = { proof: Buffer.alloc(32, 7).toString('base64url') }
  for (let n = 0; n < TRIES; n++) {
    expect(isOver()).toBe(false)
    await expect(new MadeUpPhone().link(text, wrong)).rejects.toThrow()
  }
  await expect.poll(isOver).toBe(true)
  expect(session.look()).toBeNull()
  await expect(new MadeUpPhone().link(text)).rejects.toThrow()
})

test('after five minutes it is over, and also when nobody looks at the page any more', async () => {
  const first = await alone()
  for (let at = 0; at < LINK_MS - 10_000; at += 10_000) {
    first.pass(10_000)
    expect(first.session.look(), String(at)).not.toBeNull()
  }
  first.pass(10_000)
  expect(first.session.look()).toBeNull()
  await expect(new MadeUpPhone().link(first.text)).rejects.toThrow()

  const second = await alone()
  second.pass(30_000)
  await expect.poll(second.isOver).toBe(true)
  await expect(new MadeUpPhone().link(second.text)).rejects.toThrow()
  // A yes that comes too late links nobody.
  const third = await alone()
  const { number } = await new MadeUpPhone().link(third.text)
  third.pass(LINK_MS)
  let stored = 0
  expect(() => third.session.confirm(number, () => (stored += 1))).toThrow('no longer valid')
  expect(stored).toBe(0)
})

test('somebody in the middle can neither read nor link', async () => {
  const { session, text } = await alone()
  const code = JSON.parse(text) as { link: string[]; key: string }
  // Another Score in between, with a key of its own: the phone sees that at once and says nothing.
  const own = newIdentity()
  const heard: Buffer[] = []
  const middle = createTlsServer(
    { cert: own.certificate, key: own.key, requestCert: true, rejectUnauthorized: false },
    (socket) => void socket.on('data', (part) => heard.push(part)).on('error', () => undefined),
  )
  await new Promise<void>((done) => middle.listen(0, '127.0.0.1', done))
  const { port } = middle.address() as AddressInfo
  const changed = JSON.stringify({ ...code, link: [`127.0.0.1:${port}`] })
  await expect(new MadeUpPhone().link(changed)).rejects.toThrow('This isn’t my Score')
  expect(heard).toEqual([])
  middle.close()

  // Who only passes the bytes on reads nothing in them.
  const passed: Buffer[] = []
  const relay = createServer((near) => {
    const far = connectTcp({ host: '127.0.0.1', port: portOf(code.link[0]!) })
    near.on('data', (part) => void (passed.push(part), far.write(part))).on('error', () => undefined) // prettier-ignore
    far.on('data', (part) => void (passed.push(part), near.write(part))).on('error', () => undefined) // prettier-ignore
    near.on('close', () => far.destroy())
    far.on('close', () => near.destroy())
  })
  await new Promise<void>((done) => relay.listen(0, '127.0.0.1', done))
  const at = `127.0.0.1:${(relay.address() as AddressInfo).port}`
  const phone = new MadeUpPhone('A name to look for')
  const { number, end } = await phone.link(JSON.stringify({ ...code, link: [at] }))
  expect(session.look()?.asks?.number).toBe(number)
  const all = Buffer.concat(passed).toString('latin1')
  for (const word of [phone.name, number, 'proof', 'nonce']) expect(all).not.toContain(word)
  end()
  relay.close()
  await session.close()
})
test('a proof that somebody saw is worth nothing with another key', async () => {
  const { session, text } = await alone()
  const code = JSON.parse(text) as { link: string[]; key: string }
  // The real phone's whole request, sent by one with a key of its own.
  const stranger = new MadeUpPhone()
  const real = new MadeUpPhone()
  const socket = await stranger.connect(portOf(code.link[0]!), code.key)
  const proof = phoneProof(Buffer.from((JSON.parse(text) as { secret: string }).secret, 'base64url'), { score: stranger.scoreKey!, phone: real.tls.spki, name: 'My phone', approval: Buffer.alloc(0) }) // prettier-ignore
  await expect(over(socket, 'POST', '/app/v1/link', { name: 'My phone', approval: null, proof: proof.toString('base64url') })).rejects.toThrow() // prettier-ignore
  expect(session.look()?.asks).toBeNull()
  await session.close()
})

test('the little listener has one address and says nothing else', async () => {
  const { session, text } = await alone()
  const { link, key } = JSON.parse(text) as { link: string[]; key: string }
  const port = portOf(link[0]!)
  const phone = new MadeUpPhone()
  for (const [method, path] of [
    ['GET', '/'],
    ['GET', '/app/v1/link'],
    ['GET', '/app/v1/hello'],
    ['POST', '/app/v1/link/'],
    ['PUT', '/app/v1/link'],
    ['OPTIONS', '/app/v1/link'],
  ] as const) {
    // prettier-ignore
    const socket = await phone.connect(port, key)
    await expect(over(socket, method, path), `${method} ${path}`).rejects.toThrow()
  }
  // Without a certificate it ends before HTTP too.
  expect((await speak(port, 'GET /app/v1/link HTTP/1.1\r\nHost: a\r\n\r\n')).said).toBe('')
  const big = await phone.connect(port, key)
  await expect(over(big, 'POST', '/app/v1/link', { name: 'a'.repeat(5000) })).rejects.toThrow()
  await session.close()
})

test('a phone can be linked once, and there is an end to how many', async () => {
  const { score } = await withDoor()
  const phone = await linkPhone(score)
  const { code, id } = await beginLink(score)
  const { number } = await phone.link(code)
  expect((await score.request('POST', `${ROOT}/link/confirm`, { id, number })).statusCode).toBe(409)
  for (let n = 1; n < 10; n++) await linkPhone(score, new MadeUpPhone(`Phone ${n}`))
  const last = await beginLink(score)
  const eleventh = await new MadeUpPhone().link(last.code)
  const refused = await score.request('POST', `${ROOT}/link/confirm`, { id: last.id, number: eleventh.number }) // prettier-ignore
  expect(refused.statusCode).toBe(409)
  expect(refused.json()).toMatchObject({ error: { message: expect.stringContaining('Remove one first') } }) // prettier-ignore
  expect(await phonesOf(score)).toHaveLength(10)
}, 60_000)
