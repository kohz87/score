import type { X509Certificate } from 'node:crypto'
import { connect as connectTcp, createServer, type AddressInfo } from 'node:net'
import { connect } from 'node:tls'
import { expect, test } from 'vitest'
import { MadeUpPhone, over } from './made-up-phone.ts'
import { HELLO, madeUpDoor, speak, speakPlain, WIDE } from './listener-helpers.ts'

const ownKey = (phone: MadeUpPhone) => ({
  cert: phone.certificate,
  key: phone.tls.privateKey.export({ type: 'pkcs8', format: 'pem' }),
})

test('a phone whose key is known speaks, and the door says who it is', async () => {
  const phone = new MadeUpPhone()
  const { port, key, read, listener } = await madeUpDoor([phone])
  const socket = await phone.connect(port, key)
  expect(socket.getProtocol()).toBe('TLSv1.3')
  expect((await over(socket, 'GET', '/x')).bytes.toString()).toBe('phone-0')
  expect(read).toEqual(['GET /x score:80'])
  expect(listener.has('phone-0')).toBe(true)
  listener.drop('phone-0')
  await new Promise((done) => socket.once('close', done))
  expect(listener.has('phone-0')).toBe(false)
})

test('nobody else gets a byte of an answer, and no code of Score reads a byte of theirs', async () => {
  const phone = new MadeUpPhone()
  const door = await madeUpDoor([phone], { limits: WIDE })
  const { port, read } = door
  const other = new MadeUpPhone()
  const tries: [string, Promise<{ said: string }>][] = [
    ['no certificate', speak(port, HELLO)],
    ['a key that nobody linked', speak(port, HELLO, ownKey(other))],
    ['TLS 1.2', speak(port, HELLO, { ...ownKey(phone), maxVersion: 'TLSv1.2' })],
    ['HTTP without TLS', speakPlain(port, HELLO)],
    ['noise', speakPlain(port, Buffer.alloc(100_000, 0x16))],
    ['another protocol', speak(port, HELLO, { ...ownKey(other), ALPNProtocols: ['h2'] })],
  ]
  for (const [name, trying] of tries) {
    const { said } = await trying
    // Before TLS an alert of OpenSSL, which every server in the world gives: seven bytes and no word.
    expect(said, name).not.toMatch(/HTTP|score|[a-z]{4}/i)
    expect(said.length, name).toBeLessThanOrEqual(7)
  }
  expect(read).toEqual([])
  expect(door.strangers()).toBe(tries.length)
})

test('a connection of the phone that somebody recorded on the way opens nothing when it is played again', async () => {
  const phone = new MadeUpPhone()
  const door = await madeUpDoor([phone], { limits: WIDE })
  const recorded: Buffer[] = []
  const onTheWay = createServer((near) => {
    const far = connectTcp({ host: '127.0.0.1', port: door.port })
    near.on('data', (part) => void (recorded.push(part), far.write(part)))
    far.on('data', (part) => void near.write(part))
    for (const [one, other] of [[near, far], [far, near]] as const) one.on('close', () => other.destroy()).on('error', () => undefined) // prettier-ignore
  })
  await new Promise<void>((done) => onTheWay.listen(0, '127.0.0.1', done))
  const socket = await phone.connect((onTheWay.address() as AddressInfo).port, door.key)
  expect((await over(socket, 'GET', '/secret-path')).status).toBe(200)
  socket.destroy()
  onTheWay.close()
  const all = Buffer.concat(recorded)
  expect(all.length).toBeGreaterThan(500)
  expect(all.toString('latin1')).not.toContain('secret-path')
  // Its answer is Score's part of a new handshake; after that nothing fits.
  await speakPlain(door.port, all)
  expect(door.read).toHaveLength(1)
})

test('the phone speaks only with the key of the QR code', async () => {
  const phone = new MadeUpPhone()
  const one = await madeUpDoor([phone])
  const two = await madeUpDoor([phone])
  await expect(phone.connect(two.port, one.key)).rejects.toThrow('This isn’t my Score')
  expect(two.read).toEqual([])
})

test('nothing of an earlier connection opens a later one: each brings its key again', async () => {
  const phone = new MadeUpPhone()
  const door = await madeUpDoor([phone], { limits: WIDE })
  const sessionOf = await new Promise<Buffer>((resolve) => {
    const socket = connect({ host: '127.0.0.1', port: door.port, rejectUnauthorized: false, ...ownKey(phone) }) // prettier-ignore
    // OpenSSL hands one out even when it is told not to; nobody keeps the other half of it.
    socket.on('session', resolve)
    socket.on('secureConnect', () => socket.write(HELLO))
  })
  const again = await phone.connect(door.port, door.key, { session: sessionOf })
  expect(again.isSessionReused()).toBe(false)
  expect((await over(again, 'GET', '/x')).status).toBe(200)
  // Without the key it is worth nothing, and with the key of a phone that was removed neither.
  const session = { session: sessionOf }
  expect((await speak(door.port, HELLO, session)).said).toBe('')
  door.known.clear()
  expect((await speak(door.port, HELLO, { ...ownKey(phone), ...session })).said).toBe('')
  expect(door.read).toHaveLength(2)
})

test('who says nothing, half of something or half of a request holds nothing for long', async () => {
  const phone = new MadeUpPhone()
  const door = await madeUpDoor([phone], { limits: WIDE })
  const silent = speakPlain(door.port, null)
  const half = speakPlain(door.port, Buffer.from('16030100f8010000f40303', 'hex'))
  // A known phone too: it may be a stolen one.
  const slow = speak(door.port, 'GET /x HTTP/1.1\r\nHost: a\r\n', ownKey(phone))
  const body = speak(door.port, 'POST /x HTTP/1.1\r\nHost: a\r\nContent-Length: 9\r\n\r\nab', ownKey(phone)) // prettier-ignore
  for (const one of await Promise.all([silent, half])) {
    expect(one.said).toBe('')
    expect(one.ms).toBeGreaterThan(900)
    expect(one.ms).toBeLessThan(5000)
  }
  for (const one of await Promise.all([slow, body])) expect(one.ms).toBeLessThan(8000)
})

test('one phone has a few connections, and the oldest makes way', async () => {
  const phone = new MadeUpPhone()
  const door = await madeUpDoor([phone], { limits: WIDE, mostEach: 3 })
  const sockets: Awaited<ReturnType<MadeUpPhone['connect']>>[] = []
  for (let n = 0; n < 5; n++) {
    const socket = await phone.connect(door.port, door.key)
    expect((await over(socket, 'GET', `/${n}`)).status).toBe(200)
    sockets.push(socket)
  }
  await expect.poll(() => sockets.map((socket) => socket.destroyed)).toEqual([true, true, false, false, false]) // prettier-ignore
})
test('there are never more connections than the most, and closing ends all of them at once', async () => {
  const phone = new MadeUpPhone()
  const door = await madeUpDoor([phone], { limits: WIDE, most: 5, mostEach: 9, handshakeMs: 60_000 }) // prettier-ignore
  const held = Array.from({ length: 4 }, () => speakPlain(door.port, null))
  await expect.poll(() => door.strangers()).toBe(0)
  const socket = await phone.connect(door.port, door.key)
  expect((await over(socket, 'GET', '/x')).status).toBe(200)
  expect((await speakPlain(door.port, null)).ms).toBeLessThan(1000)
  const from = performance.now()
  await door.listener.close()
  expect(performance.now() - from).toBeLessThan(500)
  await Promise.all(held)
  await expect.poll(() => socket.destroyed).toBe(true)
  await expect(phone.connect(door.port, door.key)).rejects.toThrow()
})

test('the certificate says nothing to whoever only looks', async () => {
  const door = await madeUpDoor([])
  const seen = await new Promise<X509Certificate>((resolve) => {
    const socket = connect({ host: '127.0.0.1', port: door.port, rejectUnauthorized: false })
    socket.on('error', () => undefined)
    socket.on('secureConnect', () => resolve(socket.getPeerX509Certificate()!))
  })
  expect(seen.subject).toBe('CN=local')
  expect(seen.raw.toString('latin1')).not.toMatch(/score/i)
})
