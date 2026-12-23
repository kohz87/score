import { afterEach, expect, test, vi } from 'vitest'
import { canonicalHost, checkedConnect } from '../../src/net/checked-connect.ts'
import { FakeSocket, fakeNet, OTHER, PUBLIC } from './pinned-helpers.ts'

afterEach(() => void vi.useRealTimers())

const RULE = { allow: 'public', connectMs: 10_000 } as const
const open = (parts: Parameters<typeof fakeNet>[0], signal = new AbortController().signal) => {
  const fake = fakeNet(parts)
  return {
    fake,
    work: checkedConnect({ host: 'pages.example', port: 443 }, RULE, signal, fake.net),
  }
}

test('a socket at another address than the one checked is closed', async () => {
  const { fake, work } = open({ remote: () => OTHER })
  await expect(work).rejects.toMatchObject({ code: 'address' })
  expect(fake.sockets[0]!.destroyed).toBe(true)
})

test('the next address is tried when one doesn’t answer, at most four of them', async () => {
  const many = Array.from({ length: 100 }, (_, i) => `93.184.215.${i}`)
  const first = open({
    names: { 'pages.example': [[OTHER, PUBLIC]] },
    connect: async ({ address }) => {
      if (address === OTHER) throw new Error('No answer')
      return new FakeSocket(address, () => {})
    },
  })
  expect((await first.work).remoteAddress).toBe(PUBLIC)
  const none = open({
    names: { 'pages.example': [many] },
    connect: () => Promise.reject(new Error('No answer')),
  })
  await expect(none.work).rejects.toMatchObject({ code: 'network' })
  expect(none.fake.connects).toHaveLength(4)
})

test('the time covers the lookup, and a socket that comes too late is closed', async () => {
  vi.useFakeTimers()
  const lost = open({})
  lost.fake.net.lookup = () => new Promise(() => {})
  const never = checkedConnect(
    { host: 'pages.example', port: 443 }, RULE, new AbortController().signal, lost.fake.net,
  ) // prettier-ignore
  const said = expect(never).rejects.toMatchObject({ code: 'timeout' })
  await vi.advanceTimersByTimeAsync(RULE.connectMs)
  await said
  const socket = Promise.withResolvers<FakeSocket>()
  const slow = open({ connect: () => socket.promise })
  const late = expect(slow.work).rejects.toMatchObject({ code: 'timeout' })
  await vi.advanceTimersByTimeAsync(RULE.connectMs)
  await late
  const came = new FakeSocket(PUBLIC, () => {})
  socket.resolve(came)
  await vi.advanceTimersByTimeAsync(0)
  expect(came.destroyed).toBe(true)
})

test('an abort comes back as the caller’s reason, and closes a socket that was handed over', async () => {
  const stop = new AbortController()
  const { work } = open({}, stop.signal)
  const socket = await work
  stop.abort(new Error('Enough'))
  expect(socket.destroyed).toBe(true)
  await expect(open({}, stop.signal).work).rejects.toThrow('Enough')
})

test('a host has one spelling', () => {
  expect(['Pages.Example.', 'a_b.example', '[2A00::1]', PUBLIC, 'XN--Bcher-kva.example'].map(canonicalHost)).toEqual([
    'pages.example', 'a_b.example', '2a00::1', PUBLIC, 'xn--bcher-kva.example',
  ]) // prettier-ignore
  for (const text of ['', '.', 'a..b', 'a b', 'bücher.example', 'ｅ.example', '1', '1.2.3.4.', `[${PUBLIC}]`, '[::1', 'a%2eb', 'a:80'])
    expect(canonicalHost(text), text).toBeNull()
}) // prettier-ignore
