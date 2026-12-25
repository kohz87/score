import { execFile } from 'node:child_process'
import { connect as connectTcp, createServer, type AddressInfo, type Socket } from 'node:net'
import { promisify } from 'node:util'
import { afterEach, expect, test } from 'vitest'
import { certificateOfSize, hostileChain } from './hostile-chains.ts'
import { MadeUpPhone, newKey, over } from './made-up-phone.ts'
import { HELLO, madeUpDoor, speak, WIDE } from './listener-helpers.ts'
import { HELLO_MAX, Narrow, ONE_READ, REST_MAX } from '../../src/phone/narrow.ts'

// How much a connection may send before its handshake is done (decision 232, review of A0).

const ends: (() => void)[] = []
afterEach(() => ends.splice(0).forEach((end) => end()))

/** Both ends of a connection, one of them behind a `Narrow` that a made-up TLS reads. */
async function pair(limits: { hello: number; rest: number }) {
  const { promise, resolve } = Promise.withResolvers<Socket>()
  const server = createServer(ONE_READ, resolve)
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  const far = connectTcp({ host: '127.0.0.1', port: (server.address() as AddressInfo).port })
  far.on('error', () => undefined)
  const raw = await promise
  const narrow = new Narrow(raw, limits)
  let read = 0
  narrow.on('data', (part: Buffer) => (read += part.length))
  ends.push(() => (far.destroy(), narrow.destroy(), server.close()))
  return { far, raw, narrow, read: () => read }
}
const send = (socket: Socket, bytes: number) => socket.write(Buffer.alloc(bytes, 1))
const pause = () => new Promise((next) => setTimeout(next, 60))

test('up to the limit everything passes, in one piece or in many; one byte more ends it, and that byte is never read', async () => {
  for (const pieces of [1, 10]) {
    const { far, narrow, read } = await pair({ hello: 1000, rest: 500 })
    for (let n = 0; n < pieces; n++) {
      send(far, 1000 / pieces)
      await pause()
    }
    expect([read(), narrow.destroyed]).toEqual([1000, false])
    send(far, 1)
    await expect.poll(() => narrow.destroyed).toBe(true)
    expect(read()).toBe(1000)
  }
  const { far, narrow, read } = await pair({ hello: 1000, rest: 500 })
  send(far, 60_000)
  await expect.poll(() => narrow.destroyed).toBe(true)
  expect(read()).toBe(1000)
})
test('once Score has answered less may come, whatever was left before', async () => {
  const { far, narrow, read } = await pair({ hello: 1000, rest: 500 })
  send(far, 200)
  await expect.poll(read).toBe(200)
  // In as many pieces as it likes: that gives nothing back.
  for (let n = 0; n < 3; n++) narrow.write(Buffer.alloc(10))
  send(far, 400)
  await expect.poll(read).toBe(600)
  narrow.write(Buffer.alloc(10))
  send(far, 101)
  await expect.poll(() => narrow.destroyed).toBe(true)
  expect(read()).toBe(700)
})
test('after the handshake there is no limit, also for what came in one piece with its end', async () => {
  const { far, narrow, read } = await pair({ hello: 1000, rest: 500 })
  narrow.once('data', () => narrow.widen())
  send(far, 50_000)
  await expect.poll(read).toBe(50_000)
  send(far, 500_000)
  await expect.poll(read).toBe(550_000)
  expect(narrow.destroyed).toBe(false)
})
test('of what comes too early one read of 64 KB is held, the network waits meanwhile, and the end of a connection frees it', async () => {
  const all = await Promise.all(Array.from({ length: 20 }, () => pair({ hello: 1000, rest: 500 })))
  let [each, together] = [0, 0]
  const look = () => {
    const held = all.map(({ raw, narrow }) => (narrow.destroyed ? 0 : raw.readableLength))
    each = Math.max(each, ...held)
    together = Math.max(together, held.reduce((a, b) => a + b)) // prettier-ignore
  }
  for (const { far, narrow } of all) {
    // Before Score is asked for a turn, and at each.
    narrow.on('data', look)
    send(far, 5_000_000)
  }
  await expect.poll(() => all.every(({ narrow }) => narrow.destroyed)).toBe(true)
  // It held something, or this shows nothing.
  expect(together).toBeGreaterThan(65_536)
  expect(each).toBeLessThanOrEqual(65_536)
  // The one that was held, and at most one more on its way when it was given on.
  for (const { raw, read } of all) {
    expect(raw.bytesRead).toBeLessThanOrEqual(2 * 65_536)
    expect(read()).toBe(1000)
  }
})
test('what comes after the handshake waits for whoever reads it', async () => {
  const { far, raw, narrow, read } = await pair({ hello: 1000, rest: 500 })
  narrow.once('data', () => {
    narrow.widen()
    narrow.pause()
  })
  send(far, 5_000_000)
  await pause()
  expect(raw.bytesRead).toBeLessThan(500_000)
  narrow.resume()
  await expect.poll(read).toBe(5_000_000)
})

test('one certificate as large as a phone’s can be is let in, and a larger one isn’t', async () => {
  const phone = new MadeUpPhone()
  const door = await madeUpDoor([phone], { limits: WIDE, mostEach: 50 })
  const key = phone.tls.privateKey.export({ type: 'pkcs8', format: 'pem' })
  // What the app makes, 1 KB as docs/APP-API.md promises, and close to the limit.
  for (const size of [0, 1024, 1700]) {
    const { cert, bytes } = certificateOfSize(phone.tls, size)
    expect(bytes).toBeGreaterThanOrEqual(size)
    expect((await speak(door.port, HELLO.replace('\r\n\r\n', '\r\nConnection: close\r\n\r\n'), { cert, key })).said, String(bytes)).toMatch(/^HTTP\/1\.1 200/) // prettier-ignore
  }
  const read = door.read.length
  for (const size of [REST_MAX - 100, REST_MAX + 1, HELLO_MAX + 1, 40_000]) {
    const { cert } = certificateOfSize(phone.tls, size)
    expect((await speak(door.port, HELLO, { cert, key })).said, String(size)).toBe('')
  }
  expect(door.read).toHaveLength(read)
  // A first request of 60 KB right behind the handshake.
  const socket = await phone.connect(door.port, door.key)
  expect((await over(socket, 'POST', '/big', Buffer.alloc(60_000)))!.status).toBe(200)
})

test('more than one certificate is refused, also with the key of a linked phone and with few bytes', async () => {
  const phone = new MadeUpPhone()
  const door = await madeUpDoor([phone], { limits: WIDE })
  const key = phone.tls.privateKey.export({ type: 'pkcs8', format: 'pem' })
  const { cert } = certificateOfSize(phone.tls, 0)
  const second = certificateOfSize(newKey(), 0)
  expect(2 * second.bytes).toBeLessThan(1024)
  expect((await speak(door.port, HELLO, { cert: cert + second.cert, key })).said).toBe('')
  expect(door.read).toEqual([])
  const chain = hostileChain('P-521', 2)
  expect((await speak(door.port, HELLO, { cert: chain.cert, key: chain.key })).said).toBe('')
})

test('Score never asks for a compressed certificate, which could be small on its way and large to check', async () => {
  const door = await madeUpDoor([], { limits: WIDE })
  const asking = promisify(execFile)('openssl', ['s_client', '-connect', `127.0.0.1:${door.port}`, '-tls1_3', '-msg']) // prettier-ignore
  asking.child.stdin!.end()
  const { stdout } = await asking.catch((error: { stdout: string }) => error)
  const [, hex] = /CertificateRequest\n((?: {4}[0-9a-f ]+\n)+)/.exec(stdout)!
  // One extension, signature_algorithms (13), with one algorithm.
  expect(hex!.replace(/\s+/g, '')).toBe('0d00000b000008000d000400020403')
})
