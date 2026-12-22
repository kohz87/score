import { afterEach, expect, test, vi } from 'vitest'
import { PinnedError, pinnedRequest, type PinnedRule } from '../../src/net/pinned-client.ts'
import { fakeNet, page, RULE, type Answer, type FakeNet } from './pinned-helpers.ts'

const never = new AbortController().signal
const MAX = RULE.maxBytes

async function outcome(fake: FakeNet, rule: Partial<PinnedRule> = {}): Promise<number | string> {
  try {
    const { body } = await pinnedRequest(
      { ...RULE, ...rule },
      { method: 'GET', path: '/' },
      never,
      fake.net,
    )
    let size = 0
    for await (const piece of body) size += piece.byteLength
    return size
  } catch (error) {
    return error instanceof PinnedError ? error.code : String(error)
  }
}

const HEAD = 'HTTP/1.1 200 OK\r\n'
const chunk = (size: number) => [`${size.toString(16)}\r\n`, Buffer.alloc(size, 97), '\r\n']

afterEach(() => vi.useRealTimers())

test.each([
  ['with a length', (size: number): Answer => (_, s) => s.reply(`${HEAD}content-length: ${size}\r\n\r\n`, Buffer.alloc(size))],
  ['until the end', (size: number): Answer => (_, s) => s.reply(`${HEAD}\r\n`, Buffer.alloc(size), null)],
  ['in pieces', (size: number): Answer => (_, s) => s.reply(`${HEAD}transfer-encoding: chunked\r\n\r\n`, ...chunk(size - 1), ...chunk(1), '0\r\n\r\n')],
])('5 MB is read and one byte more is not, %s', async (_, answer) => {
  expect(await outcome(fakeNet({ answer: answer(MAX) }))).toBe(MAX)
  const over = fakeNet({ answer: answer(MAX + 1) })
  expect(await outcome(over)).toBe('too_large')
  expect(over.sockets[0]!.destroyed).toBe(true)
}) // prettier-ignore

test('a false length: too much is never read, too little is no page', async () => {
  const says = (length: number | string, body: string) =>
    fakeNet({ answer: (_, s) => s.reply(`${HEAD}content-length: ${length}\r\n\r\n${body}`, null) })
  expect(await outcome(says(3, 'hello'))).toBe(3)
  expect(await outcome(says(9, 'hello'))).toBe('network')
  expect(await outcome(says('-1', 'hello'))).toBe('network')
  expect(await outcome(says('5\r\ntransfer-encoding: chunked', 'hello'))).toBe('network')
})

test('a body that never ends stops at the limit', async () => {
  let sent = 0
  const answer: Answer = (_, socket) => {
    socket.reply(`${HEAD}transfer-encoding: chunked\r\n\r\n`)
    const more = () => {
      if (socket.destroyed) return
      sent += 50_000
      socket.reply(...chunk(50_000))
      setImmediate(more)
    }
    more()
  }
  expect(await outcome(fakeNet({ answer }), { maxBytes: 1_000_000 })).toBe('too_large')
  expect(sent).toBeLessThan(10_000_000)
})

test('headers over 32 KB, and an encoding hidden behind 3000 others', async () => {
  const many = (count: number) => 'a:b\r\n'.repeat(count)
  expect(await outcome(fakeNet({ answer: `${HEAD}${many(3000)}content-length: 0\r\n\r\n` }))).toBe(
    0,
  )
  expect(
    await outcome(
      fakeNet({ answer: `${HEAD}${many(3000)}content-encoding: br\r\ncontent-length: 0\r\n\r\n` }),
    ),
  ).toBe('network')
  expect(await outcome(fakeNet({ answer: `${HEAD}a: ${'b'.repeat(33_000)}\r\n\r\n` }))).toBe(
    'network',
  )
})

test.each([
  'content-encoding: gzip',
  'content-encoding: identity, br',
  'transfer-encoding: gzip, chunked',
])('packed: %s is refused', async (header) => {
  expect(await outcome(fakeNet({ answer: `${HEAD}${header}\r\n\r\n0\r\n\r\n` }))).toBe('network')
})

/** Lets the clock run while the promise is open. */
async function timed(work: Promise<number | string>, stepMs: number) {
  const began = performance.now()
  let ended: { result: number | string; ms: number } | null = null
  void work.then((result) => (ended = { result, ms: performance.now() - began }))
  for (let i = 0; i < 1000 && ended === null; i += 1) await vi.advanceTimersByTimeAsync(stepMs)
  return ended
}

test('each silence has its own limit', async () => {
  vi.useFakeTimers()
  const wait = () => new Promise<never>(() => {})
  const looking = fakeNet()
  looking.net.lookup = wait
  expect(await timed(outcome(looking), 100)).toMatchObject({ result: 'timeout', ms: 10_000 })
  expect(await timed(outcome(fakeNet({ connect: wait })), 100)).toMatchObject({
    result: 'timeout',
    ms: 10_000,
  })
  expect(await timed(outcome(fakeNet({ secure: wait })), 100)).toMatchObject({
    result: 'timeout',
    ms: 10_000,
  })
  const silent = fakeNet({ answer: () => {} })
  expect(await timed(outcome(silent, { firstByteMs: 7000 }), 100)).toMatchObject({
    result: 'timeout',
    ms: 7000,
  })
  expect(silent.sockets[0]!.destroyed).toBe(true)
  expect(vi.getTimerCount()).toBe(0)
})

test('one byte every 80 seconds: the silence ends it, and else the time in all', async () => {
  vi.useFakeTimers()
  const drip: Answer = (_, socket) => {
    socket.reply(`${HEAD}content-length: 1000\r\n\r\n`)
    const timer = setInterval(
      () => (socket.destroyed ? clearInterval(timer) : socket.reply('x')),
      80_000,
    )
  }
  expect(await timed(outcome(fakeNet({ answer: drip })), 1000)).toMatchObject({
    result: 'timeout',
    ms: 30_000,
  })
  const patient = { idleMs: 100_000, totalMs: 300_000 }
  expect(await timed(outcome(fakeNet({ answer: drip }), patient), 1000)).toMatchObject({
    result: 'timeout',
    ms: 300_000,
  })
})

test('an answer nobody reads is closed when its time is over, and leaves no timer', async () => {
  vi.useFakeTimers()
  const fake = fakeNet({ answer: page('x'.repeat(100)).slice(0, -1) })
  await pinnedRequest({ ...RULE, totalMs: 5000 }, { method: 'GET', path: '/' }, never, fake.net)
  await vi.advanceTimersByTimeAsync(5000)
  expect(fake.sockets[0]!.destroyed).toBe(true)
  expect(await outcome(fakeNet(), { totalMs: 5000 })).toBe(5)
  await vi.advanceTimersByTimeAsync(0)
  expect(vi.getTimerCount()).toBe(0)
})
