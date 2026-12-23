import { duplexPair, type Duplex } from 'node:stream'
import { afterEach, expect, test, vi } from 'vitest'
import { LIMITS } from '../../../src/desks/proxy/desk-proxy.ts'
import { Link } from '../../../src/desks/proxy/link.ts'
import { page, PUBLIC } from '../../net/pinned-helpers.ts'
import { connectTo, get, proxyWith, statusOf, turn, until } from './proxy-helpers.ts'

afterEach(() => void vi.useRealTimers())

/** The web's side of each connection, in the test's hands. */
function farSides() {
  const far: Duplex[] = []
  const near: Duplex[] = []
  const connect = async () => {
    const [ours, theirs] = duplexPair()
    ours.on('error', () => {})
    theirs.on('error', () => {})
    near.push(ours)
    far.push(theirs)
    return Object.assign(ours, { remoteAddress: PUBLIC })
  }
  return { far, near, connect }
}
async function tunnelled(parts: Parameters<typeof proxyWith>[0] = {}) {
  const sides = farSides()
  const made = await proxyWith({ connect: sides.connect, ...parts })
  const open = async () => {
    const dialled = made.dial()
    dialled.near.write(connectTo('pages.example:443'))
    await until(() => dialled.got().includes('\r\n\r\n'))
    return dialled
  }
  return { ...made, ...sides, open }
}

test('what no opened page asked for is refused without a lookup, a word or a trace (R6-4e)', async () => {
  const keys: string[] = []
  const { fake, say, events } = await proxyWith({
    asked: (desk, key) => (keys.push(`${desk} ${key}`), false),
  })
  for (const request of [
    connectTo('www.google.com:443'), connectTo('www.gstatic.com:443'), get('http://127.0.0.1:8750/'), connectTo('a.example:8443'),
  ]) {
    const answer = await say(request)
    expect(statusOf(answer)).toBe(403)
    expect(answer).toMatch(/content-length: 0\r\n[^]*\r\n\r\n$/)
  } // prettier-ignore
  expect(keys).toEqual([
    'builder https://www.google.com:443', 'builder https://www.gstatic.com:443', 'builder http://127.0.0.1:8750',
    'builder https://a.example:8443', 'builder http://a.example:8443',
  ]) // prettier-ignore
  expect([fake.lookups, fake.connects, events]).toEqual([[], [], []])
})

// R6-4d, open on purpose: pages load parts from many hosts, so a page can also send there what is on it.
test('an allowed page can send what it holds to a host nobody was asked about', async () => {
  const { fake, say } = await proxyWith({ answer: page('thanks') })
  await say(get('http://collector.example/?what=the-text-of-the-page'))
  expect(fake.sockets[0]!.sent).toContain('GET /?what=the-text-of-the-page')
})

test('a tunnel carries bytes both ways, and what was said before the end still arrives', async () => {
  const { open, far, events } = await tunnelled()
  const { near, got, closed } = await open()
  let heard = ''
  far[0]!.on('data', (piece: Buffer) => (heard += piece.toString()))
  near.write('from the browser')
  await until(() => heard === 'from the browser')
  far[0]!.end('the last words')
  await until(() => got().endsWith('the last words'))
  near.end()
  await closed
  await until(() => events.length === 2)
  expect(events).toEqual([
    { desk: 'builder', host: 'pages.example', kind: 'reached' },
    { desk: 'builder', host: 'pages.example', kind: 'ended', bytes: 30 },
  ])
})

test('bytes that came with the CONNECT are not lost', async () => {
  const { dial, far } = await tunnelled()
  dial().near.write(`${connectTo('pages.example:443')}early`)
  await until(() => far.length === 1)
  let heard = ''
  far[0]!.on('data', (piece: Buffer) => (heard += piece.toString()))
  await until(() => heard === 'early')
})

test('the 101st connection is refused, and one that ended makes room', async () => {
  const { open, say, far } = await tunnelled()
  const all = []
  for (let i = 0; i < LIMITS.connections; i += 1) all.push(await open())
  expect(statusOf(await say(connectTo('pages.example:443')))).toBe(503)
  all[0]!.near.end()
  far[0]!.resume().end()
  await all[0]!.closed
  await open()
  expect(far).toHaveLength(LIMITS.connections + 1)
})

test('closing a desk closes every connection within a second, in every phase (R6-4f)', async () => {
  const { open, dial, near, proxy, fake } = await tunnelled({
    names: { 'pages.example': [[PUBLIC]] },
  })
  const all = [await open(), await open(), dial(), dial()]
  all[2]!.near.write('GET http://pages')
  const start = performance.now()
  await proxy.close('builder')
  await Promise.all(all.map((one) => one.closed))
  expect(performance.now() - start).toBeLessThan(1000)
  expect(near.every((socket) => socket.destroyed)).toBe(true)
  expect(fake.connects).toHaveLength(2)
})

test('an answer of the name server, or a connection, that comes after the desk was closed is of no use', async () => {
  const late = Promise.withResolvers<{ address: string }[]>()
  const slow = await proxyWith({ lookup: () => late.promise })
  const one = slow.dial()
  one.near.write(connectTo('pages.example:443'))
  await turn()
  await slow.proxy.close('builder')
  late.resolve([{ address: PUBLIC }])
  await one.closed
  await turn()
  expect(slow.fake.connects).toEqual([])

  const sides = farSides()
  const connected = Promise.withResolvers<void>()
  const { dial, proxy, fake } = await proxyWith({
    connect: async () => (await connected.promise, sides.connect()),
  })
  const two = dial()
  two.near.write(connectTo('pages.example:443'))
  await until(() => fake.connects.length === 1)
  await proxy.close('builder')
  connected.resolve()
  await until(() => sides.near.length === 1)
  await turn()
  expect(sides.near[0]!.destroyed).toBe(true)
  // And nothing new comes in by the old door.
  const three = dial()
  await three.closed
})

test('closing one desk leaves the other alone', async () => {
  const { open, proxy, far, dial } = await tunnelled()
  await proxy.listen('reviewer', '/made-up/reviewer')
  const mine = await open()
  const other = dial('reviewer')
  other.near.write(connectTo('pages.example:443'))
  await until(() => other.got().includes('\r\n\r\n'))
  await proxy.close('builder')
  await mine.closed
  far[1]!.write('still here')
  await until(() => other.got().endsWith('still here'))
})

test('10 seconds to connect and 5 minutes of silence', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  const never = await proxyWith({ connect: () => new Promise(() => {}) })
  const waiting = never.dial()
  waiting.near.write(connectTo('pages.example:443'))
  await until(() => never.fake.connects.length === 1)
  vi.advanceTimersByTime(LIMITS.connectMs)
  await waiting.closed
  expect(statusOf(waiting.got())).toBe(504)

  const { open, far, near } = await tunnelled()
  const { closed, got } = await open()
  vi.advanceTimersByTime(LIMITS.silenceMs - 1)
  far[0]!.write('x')
  await until(() => got().endsWith('x'))
  vi.advanceTimersByTime(LIMITS.silenceMs - 1)
  expect(near[0]!.destroyed).toBe(false)
  vi.advanceTimersByTime(1)
  await closed
  expect(near[0]!.destroyed).toBe(true)
})

test('one gigabyte a day for a desk, both ways together, also after it was off (R6-4g)', async () => {
  let at = Date.UTC(2026, 0, 5, 12)
  const { open, far, say, proxy, dial } = await tunnelled({ now: () => at })
  const { closed, near } = await open()
  const piece = Buffer.alloc(50_000_000)
  far[0]!.on('data', () => {})
  let sent = 0
  void closed.then(() => (sent = Infinity))
  for (; sent < LIMITS.dayBytes; sent += piece.length) {
    const from = sent % 100_000_000 === 0 ? near : far[0]!
    await Promise.race([closed, new Promise((resolve) => from.write(piece, resolve))])
  }
  // Exactly the day's worth went through; one byte more ends it.
  far[0]!.write('x')
  await closed
  expect(statusOf(await say(connectTo('pages.example:443')))).toBe(429)
  await proxy.close('builder')
  await proxy.listen('builder', '/made-up/builder')
  expect(statusOf(await say(connectTo('pages.example:443')))).toBe(429)
  at += 86_400_000
  const tomorrow = dial()
  tomorrow.near.write(connectTo('pages.example:443'))
  await until(() => statusOf(tomorrow.got()) === 200)
})

/** Writes until the other end takes nothing more, and says how much went in. */
async function fill(into: Duplex): Promise<number> {
  const piece = Buffer.alloc(16_384)
  for (let sent = 0; sent < 20_000_000; sent += piece.length) {
    if (into.write(piece)) continue
    for (let i = 0; i < 50 && into.writableNeedDrain; i += 1) await turn()
    if (into.writableNeedDrain) return sent
  }
  return Infinity
}
test('a slow reader on either side makes the other one wait; nothing piles up in Score', async () => {
  const { open, far } = await tunnelled()
  const { near } = await open()
  near.pause()
  expect(await fill(far[0]!)).toBeLessThan(1_000_000)
  // Nobody reads on the web's side either.
  expect(await fill(near)).toBeLessThan(1_000_000)
  // And it goes on when they do.
  near.resume()
  far[0]!.resume()
  await until(() => !near.writableNeedDrain && !far[0]!.writableNeedDrain)
})

test('a connection that was closed before anybody held it ends the link, and leaves no place taken', async () => {
  const [client] = duplexPair()
  const [far] = duplexPair()
  far.destroy()
  await turn()
  let gone = 0
  const link = new Link(client, { silenceMs: 60_000, mayMove: () => true, gone: () => (gone += 1) })
  link.hold(far)
  await until(() => gone === 1)
  expect([client.destroyed, link.signal.aborted]).toEqual([true, true])
})
