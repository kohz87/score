import fc from 'fast-check'
import { expect, test } from 'vitest'
import { addressKind, parseAddress } from '../../src/net/address.ts'
import {
  PinnedError,
  pinnedRequest,
  type PinnedRequest,
  type PinnedRule,
} from '../../src/net/pinned-client.ts'
import {
  fakeNet,
  FakeSocket,
  OTHER,
  page,
  PUBLIC,
  redirect,
  RULE,
  type FakeNet,
} from './pinned-helpers.ts'

const never = new AbortController().signal
const get: PinnedRequest = { method: 'GET', path: '/a?b=1' }
const ask = (fake: FakeNet, rule: Partial<PinnedRule> = {}, req = get, signal = never) =>
  pinnedRequest({ ...RULE, ...rule }, req, signal, fake.net)
const code = (work: Promise<unknown>) =>
  work.then(
    () => 'answered',
    (error: unknown) =>
      error instanceof PinnedError ? error.code : `not a PinnedError: ${String(error)}`,
  )

test('one lookup, a connection by number, and the name on the certificate check and the Host line', async () => {
  const fake = fakeNet()
  const response = await ask(fake)
  expect(response.status).toBe(200)
  expect(await new Response(response.body).text()).toBe('hello')
  expect(fake.lookups).toEqual(['pages.example'])
  expect(fake.connects).toEqual([{ address: PUBLIC, port: 443 }])
  expect(fake.greeted).toEqual(['pages.example'])
  expect(fake.sockets[0]!.sent).toBe(
    'GET /a?b=1 HTTP/1.1\r\nhost: pages.example\r\naccept-encoding: identity\r\nConnection: close\r\n\r\n',
  )
  expect(fake.sockets[0]!.destroyed).toBe(true)
})

test('a name that changes its address is looked up once, and the first answer is used (13 #18)', async () => {
  const fake = fakeNet({ names: { 'pages.example': [[PUBLIC], ['127.0.0.1']] } })
  await (await ask(fake)).body.cancel()
  expect(fake.lookups).toHaveLength(1)
  expect(fake.connects.map(({ address }) => address)).toEqual([PUBLIC])
  // The next request asks again, and is refused.
  expect(await code(ask(fake))).toBe('address')
  expect(fake.connects).toHaveLength(1)
})

test('every answer must be allowed, and nothing connects elsewhere (13 #18)', async () => {
  const kinds = fc.constantFrom(
    PUBLIC, OTHER, '2606:4700::1', '::ffff:8.8.8.8', '127.0.0.1', '10.1.2.3', '100.64.0.1', '169.254.169.254', '0.0.0.0',
    '::1', '::ffff:127.0.0.1', '64:ff9b::a00:1', '2002:7f00:1::', 'fd00:ec2::254', 'fe80::1', 'fe80::1%eth0', 'nonsense',
  ) // prettier-ignore
  const allowed = { public: ['public'], typed_local: ['public', 'loopback', 'private', 'shared'] }
  await fc.assert(
    fc.asyncProperty(
      fc.array(kinds, { maxLength: 6 }),
      fc.constantFrom('public' as const, 'typed_local' as const),
      async (answers, allow) => {
        const fake = fakeNet({ names: { 'pages.example': [answers] } })
        const good = answers.every((text) => {
          const bytes = parseAddress(text)
          return bytes !== null && allowed[allow].includes(addressKind(bytes))
        })
        const result = await code(ask(fake, { allow }).then(({ body }) => body.cancel()))
        expect(result).toBe(answers.length === 0 ? 'network' : good ? 'answered' : 'address')
        expect(fake.lookups).toHaveLength(1)
        expect(fake.connects.map(({ address }) => address)).toEqual(
          result === 'answered' ? [answers[0]] : [],
        )
      },
    ),
    { numRuns: 300 },
  )
})

test('a hundred answers: all are checked, and at most four are tried', async () => {
  const many = Array.from({ length: 100 }, (_, i) => `93.184.215.${i}`)
  const down = () => Promise.reject(new Error('refused'))
  const fake = fakeNet({ names: { 'pages.example': [many] }, connect: down })
  expect(await code(ask(fake))).toBe('network')
  expect(fake.connects.map(({ address }) => address)).toEqual(many.slice(0, 4))
  const last = fakeNet({ names: { 'pages.example': [[...many, '10.0.0.1']] } })
  expect(await code(ask(last))).toBe('address')
  expect(last.connects).toEqual([])
})

test.each([OTHER, '127.0.0.1', undefined, 'nonsense'])(
  'a socket that ends up at %s is closed before a byte is sent',
  async (remote) => {
    const fake = fakeNet({ remote: () => remote })
    expect(await code(ask(fake))).toBe('address')
    expect(fake.sockets[0]!.sent).toBe('')
    expect(fake.sockets[0]!.destroyed).toBe(true)
    expect(fake.greeted).toEqual([])
  },
)

test.each([
  'http://0x7f.1', 'http://2130706433', 'http://127.1', 'http://0177.0.0.1', 'http://134744072', 'http://８.8.8.8',
  'http://localhost', 'http://localhost.', 'http://a.localhost', 'http://printer.local', 'http://metadata.google.internal',
  'http://127.0.0.1', 'http://[::1]', 'http://[::ffff:7f00:1]', 'http://169.254.169.254', 'http://user@pages.example',
  'http://pages.example/x', 'http://PAGES.example', 'http://pages.example:0', 'http://pages.example:99999', 'ftp://pages.example',
  'http://pages.example\t', '',
])('refused before any lookup: %j', async (origin) => {
  const fake = fakeNet()
  expect(await code(ask(fake, { origin }))).toBe('address')
  expect(fake.lookups).toEqual([])
  expect(fake.connects).toEqual([])
}) // prettier-ignore

test('an address marked as local: this computer and its network yes, cloud settings never (R3-6b)', async () => {
  for (const [origin, address, port] of [
    ['http://127.0.0.1:11434', '127.0.0.1', 11434],
    ['http://[::1]:8080', '::1', 8080],
    ['http://192.168.1.5', '192.168.1.5', 80],
  ] as const) {
    const fake = fakeNet()
    await (await ask(fake, { allow: 'typed_local', origin })).body.cancel()
    expect(fake.connects).toEqual([{ address, port }])
    expect(fake.lookups).toEqual([])
  }
  const metadata = ['169.254.169.254', '169.254.170.2', '100.100.100.200', 'fd00:ec2::254']
  const forms = metadata.flatMap((text) =>
    text.includes(':')
      ? [text]
      : [text, `::ffff:${text}`, `64:ff9b::${text}`, `64:ff9b:1::${text}`, `::${text}`],
  )
  for (const allow of ['public', 'typed_local'] as const)
    for (const address of forms) {
      const fake = fakeNet({ names: { 'server.example': [[address]] } })
      expect(await code(ask(fake, { allow, origin: 'http://server.example' })), address).toBe(
        'address',
      )
      expect(fake.connects).toEqual([])
    }
})

test('no redirect is followed: it is an answer like any other (R3-6c)', async () => {
  await fc.assert(
    fc.asyncProperty(
      fc.integer({ min: 300, max: 399 }),
      fc.oneof(fc.webUrl(), fc.constantFrom('/x', '//127.0.0.1/', 'http://169.254.169.254/')),
      async (status, location) => {
        const fake = fakeNet({ answer: redirect(location, status) })
        const response = await ask(fake)
        expect([response.status, response.headers.get('location')]).toEqual([status, location])
        await new Response(response.body).arrayBuffer()
        expect([fake.lookups.length, fake.connects.length]).toEqual([1, 1])
      },
    ),
    { numRuns: 100 },
  )
})

test('what the client says itself can’t be changed by the caller', async () => {
  const fake = fakeNet()
  const headers = {
    Host: 'evil.example',
    'Accept-Encoding': 'gzip',
    'Content-Length': '9',
    'Proxy-Authorization': 'x',
    'x-own': '1',
  }
  await (await ask(fake, {}, { method: 'POST', path: '/', headers, body: 'é' })).body.cancel()
  expect(fake.sockets[0]!.sent.toLowerCase().split('\r\n')).toEqual([
    'post / http/1.1', 'host: pages.example', 'x-own: 1', 'accept-encoding: identity', 'content-length: 2',
    'connection: close', '', 'ã©',
  ]) // prettier-ignore
  for (const path of ['http://evil.example/', 'x', ''])
    expect(await code(ask(fake, {}, { method: 'GET', path }))).toBe('other_origin')
  for (const bad of [
    { path: '/a b' },
    { path: '/a\r\nx: y' },
    { path: '/', headers: { a: 'b\r\nc: d' } },
  ])
    expect(await code(ask(fakeNet(), {}, { method: 'GET', ...bad }))).toBe('network')
})

test('no word of the other side is in an error', async () => {
  const secret = 'word-of-the-other-side'
  for (const fake of [
    fakeNet({ connect: () => Promise.reject(new Error(secret)) }),
    fakeNet({ secure: () => Promise.reject(new Error(secret)) }),
    fakeNet({ answer: `${secret}\r\n\r\n` }),
    fakeNet({
      answer: page(secret).replace('content-type', 'content-encoding: gzip\r\ncontent-type'),
    }),
    fakeNet({ answer: `HTTP/1.1 101 ${secret}\r\nconnection: upgrade\r\nupgrade: x\r\n\r\n` }),
    fakeNet({ answer: (_, socket) => socket.reply(null) }),
  ]) {
    const error: unknown = await ask(fake).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(PinnedError)
    expect((error as PinnedError).code).toBe('network')
    expect(
      `${String(error)} ${JSON.stringify(error)} ${String((error as Error).cause)}`,
    ).not.toContain(secret)
    if (fake.sockets[0]) expect(fake.sockets[0].destroyed).toBe(true)
  }
  const invalid = fakeNet({ secure: () => Promise.reject(new PinnedError('tls')) })
  expect(await code(ask(invalid))).toBe('tls')
  expect(invalid.connects).toHaveLength(1)
})

test('a stop closes the socket at every stage and gives back the caller’s own reason', async () => {
  const reason = new Error('stopped by the person')
  const wait = () => new Promise<never>(() => {})
  const stages: ((stop: () => void) => FakeNet)[] = [
    (stop) => { const fake = fakeNet(); fake.net.lookup = () => (stop(), wait()); return fake },
    (stop) => fakeNet({ connect: () => (stop(), wait()) }),
    // A connection that opens after the stop is closed too.
    (stop) => fakeNet({ connect: async ({ address }) => (stop(), late = new FakeSocket(address, () => {})) }),
    (stop) => fakeNet({ secure: () => (stop(), wait()) }),
    (stop) => fakeNet({ answer: () => stop() }),
  ] // prettier-ignore
  let late: FakeSocket | null = null
  for (const stage of stages) {
    const control = new AbortController()
    const fake = stage(() => control.abort(reason))
    await expect(ask(fake, {}, get, control.signal)).rejects.toBe(reason)
    await new Promise((resolve) => setImmediate(resolve))
    for (const socket of fake.sockets) expect(socket.destroyed).toBe(true)
  }
  expect(late!.destroyed).toBe(true)
  expect(late!.sent).toBe('')

  const control = new AbortController()
  const fake = fakeNet({ answer: page('x'.repeat(10)).slice(0, -5) })
  const { body } = await ask(fake, {}, get, control.signal)
  const reader = body.getReader()
  await reader.read()
  control.abort(reason)
  await expect(reader.read()).rejects.toBe(reason)
  expect(fake.sockets[0]!.destroyed).toBe(true)
})
