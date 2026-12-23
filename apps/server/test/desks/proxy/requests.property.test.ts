import fc from 'fast-check'
import { createServer } from 'node:http'
import { duplexPair } from 'node:stream'
import { expect, test } from 'vitest'
import { refuse } from '../../../src/desks/proxy/refusals.ts'
import { page, PUBLIC } from '../../net/pinned-helpers.ts'
import { connectTo, get, proxyWith, sentTo, statusOf, turn } from './proxy-helpers.ts'

/** How another program reads what the proxy sent: every request it finds, and what it makes of it. */
async function readBack(sent: string) {
  const found: { method: string; url: string; lines: string[]; body: string }[] = []
  const errors: string[] = []
  const reader = createServer((message) => {
    const one = {
      method: message.method!, url: message.url!, lines: message.rawHeaders, body: '',
    } // prettier-ignore
    found.push(one)
    message.on('data', (piece: Buffer) => (one.body += piece.toString('latin1')))
  })
  reader.on('clientError', (error) => errors.push(error.message))
  const [near, far] = duplexPair()
  reader.emit('connection', far)
  near.write(Buffer.from(sent, 'latin1'))
  await turn()
  await turn()
  near.destroy()
  far.destroy()
  return { found, errors }
}

const HIDDEN = 'GET http://hidden.example/ HTTP/1.1\r\nHost: hidden.example\r\n\r\n'
const harmless = fc.constantFrom(
  'Accept: */*',
  'X-One: 1',
  'Cookie: a=1',
  'Connection: x-one',
  '__proto__: x',
  'constructor: x',
)
const odd = fc.constantFrom(
  'Host: pages.example', 'Host: other.example', 'Content-Length: 5', 'Content-Length: 0', 'Content-Length: +5',
  'Content-Length: 5, 5', 'Content-Length : 5', 'Transfer-Encoding: chunked', 'Transfer-Encoding: gzip, chunked',
  'Transfer-Encoding: identity', 'Transfer-Encoding:\tchunked', ' folded: line', 'Upgrade: websocket', 'Expect: 100-continue',
  'Expect: something', 'Connection: content-length, x-one', 'Connection: close, transfer-encoding', 'X-One: 1', 'X-Two: a\rb',
  'X-Two: a\nHost: hidden.example', 'Proxy-Authorization: secret', '__proto__: x', 'constructor: x', 'X-Zero: a\0b', 'nothing',
) // prettier-ignore
const line = fc.oneof({ weight: 3, arbitrary: harmless }, { weight: 1, arbitrary: odd })
const oddStart = fc.constantFrom(
  'GET http://pages.example/a?b HTTP/1.1', 'POST http://pages.example/a HTTP/1.1', 'get http://pages.example/ HTTP/1.1',
  'POST http://pages.example/a HTTP/1.0', 'GET / HTTP/1.1', 'OPTIONS * HTTP/1.1', 'TRACE http://pages.example/ HTTP/1.1',
  'GET http://pages.example/ HTTP/2.0', 'GET http://a@pages.example/ HTTP/1.1', 'GET https://pages.example/ HTTP/1.1',
  'GET http://pages.example/ x HTTP/1.1', 'CONNECT pages.example:443 HTTP/1.1', 'DELETE http://pages.example HTTP/1.1', '',
) // prettier-ignore
const start = fc.oneof(
  {
    weight: 3,
    arbitrary: fc.constantFrom(
      'GET http://pages.example/a?b HTTP/1.1',
      'POST http://pages.example/a HTTP/1.1\r\nTransfer-Encoding: chunked',
      'PUT http://pages.example/a HTTP/1.1\r\nContent-Length: 5',
    ),
  },
  { weight: 1, arbitrary: oddStart },
)
const body = fc.constantFrom(
  '', 'hello', '5\r\nhello\r\n0\r\n\r\n', '0\r\n\r\n', 'fffffffffffffffff\r\nx', '5;a=b\r\nhello\r\n0\r\nX: y\r\n\r\n', HIDDEN,
  `0\r\n\r\n${HIDDEN}`, `hello${HIDDEN}`,
) // prettier-ignore
const wellMade = fc
  .tuple(start, fc.array(line, { maxLength: 5 }), body)
  .map(
    ([first, lines, rest]) =>
      `${[first, 'Host: pages.example', ...lines].join('\r\n')}\r\n\r\n${rest}`,
  )
const loose = fc
  .tuple(start, fc.array(line, { maxLength: 5 }), body)
  .map(([first, lines, rest]) => `${[first, ...lines].join('\r\n')}\r\n\r\n${rest}`)
const noise = fc
  .uint8Array({ maxLength: 200 })
  .map((bytes) => Buffer.from(bytes).toString('latin1'))

test('one request in, at most one out, and never one hidden in another (R6-4c)', async () => {
  let clean = 0
  await fc.assert(
    fc.asyncProperty(
      fc.oneof({ weight: 4, arbitrary: wellMade }, loose, noise),
      fc.array(fc.nat({ max: 400 }), { maxLength: 3 }),
      fc.constantFrom(true, false, false, false),
      async (bytes, cuts, short) => {
        const { fake, dial, proxy } = await proxyWith()
        const { near, got } = dial()
        const text = short ? bytes.slice(0, cuts[0] ?? 0) : bytes
        let from = 0
        for (const cut of [...cuts.sort((a, b) => a - b), text.length]) {
          near.write(Buffer.from(text.slice(from, cut), 'latin1'))
          from = Math.max(from, cut)
          await turn()
        }
        for (let i = 0; i < 5; i += 1) await turn()
        const sent = sentTo(fake.sockets)
        expect(sent.length).toBeLessThanOrEqual(1)
        if (text.startsWith('CONNECT')) {
          // A tunnel: what follows is the browser's own business, byte for byte.
          if (sent.length === 1) expect(text.endsWith(`\r\n\r\n${sent[0]!}`)).toBe(true)
        } else if (sent[0]) {
          clean += 1
          const { found, errors } = await readBack(sent[0])
          expect(errors).toEqual([])
          expect(found).toHaveLength(1)
          const { url, lines } = found[0]!
          expect(url).toMatch(/^\/(?:a(?:\?b)?)?$/)
          const names = lines.filter((_, i) => i % 2 === 0).map((name) => name.toLowerCase())
          expect(lines[names.indexOf('host') * 2 + 1]).toBe('pages.example')
          for (const name of names)
            expect(name).not.toMatch(/^(?:proxy-.*|upgrade|expect|te|trailer|keep-alive)$/)
          for (const name of ['host', 'content-length', 'transfer-encoding'])
            expect(names.filter((one) => one === name).length).toBeLessThanOrEqual(1)
          expect(names.includes('content-length') && names.includes('transfer-encoding')).toBe(
            false,
          )
        }
        expect([0, 100, 200, 400, 403, 431]).toContain(statusOf(got()))
        await proxy.close('builder')
      },
    ),
    { numRuns: 1500 },
  )
  // The property says nothing if every request was refused.
  expect(clean).toBeGreaterThan(50)
})

test.each([
  ['two Host lines', `GET http://pages.example/ HTTP/1.1\r\nHost: pages.example\r\nHost: x.example\r\n\r\n`],
  ['no Host line', `GET http://pages.example/ HTTP/1.1\r\n\r\n${HIDDEN}`],
  ['a length and pieces', `POST http://pages.example/ HTTP/1.1\r\nHost: a\r\nContent-Length: 5\r\nTransfer-Encoding: chunked\r\n\r\n0\r\n\r\n`],
  ['pieces inside another packing', get('http://pages.example/', 'Transfer-Encoding: gzip, chunked\r\n')],
  ['a line break in a header', get('http://pages.example/', 'X-One: a\nX-Two: b\r\n')],
  ['a method in small letters', get('http://pages.example/').toLowerCase()],
  ['WebSocket without a tunnel', get('http://pages.example/', 'Connection: Upgrade\r\nUpgrade: websocket\r\n')],
  ['https without a tunnel', get('https://pages.example/')],
  ['only a path', 'GET / HTTP/1.1\r\nHost: pages.example\r\n\r\n'],
  ['a user name', get('http://a:b@pages.example/')],
  ['a part after #', get('http://pages.example/#x')],
  ['a tunnel with a body', 'CONNECT pages.example:443 HTTP/1.1\r\nHost: a\r\nContent-Length: 5\r\n\r\nhello'],
  ['something else to expect', get('http://pages.example/', 'Expect: tea\r\n')],
])('refused: %s', async (_, bytes) => {
  const { fake, say } = await proxyWith()
  expect(statusOf(await say(bytes))).toBe(400)
  expect(fake.lookups).toEqual([])
}) // prettier-ignore

test('100 KB of headers, and more of them than Node counts', async () => {
  const { fake, say } = await proxyWith({ answer: page('hello') })
  expect(statusOf(await say(get('http://pages.example/', `X: ${'a'.repeat(100_000)}\r\n`)))).toBe(
    431,
  )
  expect(fake.lookups).toEqual([])
  // The 2001st would be dropped without a word: here it is a second Host line.
  const many = `${'a:\r\n'.repeat(2500)}Host: other.example\r\n`
  expect(statusOf(await say(get('http://pages.example/', many)))).toBe(400)
})

test('two requests in one piece: neither goes out; the second after the first was sent ends both', async () => {
  const { fake, say, dial } = await proxyWith({ answer: () => {} })
  expect(await say(get('http://pages.example/') + HIDDEN)).toBe('')
  expect(fake.connects).toEqual([])
  const { near, closed } = dial()
  near.write(get('http://pages.example/'))
  await expect.poll(() => fake.sockets[0]?.sent).toContain('GET / HTTP/1.1')
  near.write(HIDDEN)
  await closed
  expect(fake.connects).toEqual([{ address: PUBLIC, port: 80 }])
})

test('a request in the body of another stays a body, also when `Connection` names the length', async () => {
  const { fake, dial } = await proxyWith({ answer: () => {} })
  dial().near.write(
    get(
      'http://pages.example/',
      `Connection: Content-Length\r\nContent-Length: ${HIDDEN.length}\r\n`,
    ) + HIDDEN,
  )
  await expect.poll(() => fake.sockets[0]?.sent).toContain('hidden')
  const { found } = await readBack(fake.sockets[0]!.sent)
  expect(found.map((one) => [one.url, one.body])).toEqual([['/', HIDDEN]])
})

test('a request goes on as it was meant, with nothing about the person or Score', async () => {
  const { fake, say } = await proxyWith({ answer: page('hello') })
  const answer = await say(
    'POST http://Pages.Example:80/a?b=1 HTTP/1.1\r\nHost: wrong.example\r\nCookie: a=1\r\nCookie: b=2\r\n' +
      'Proxy-Connection: keep-alive\r\nProxy-Authorization: Basic eA==\r\nConnection: keep-alive, X-Hop\r\nX-Hop: 1\r\n' +
      'Accept: */*\r\nContent-Length: 5\r\n\r\nhello',
  )
  expect(answer).toMatch(/^HTTP\/1\.1 200 OK\r\n[^]*\r\n\r\nhello$/)
  const { found } = await readBack(fake.sockets[0]!.sent)
  expect(found).toEqual([
    {
      method: 'POST',
      url: '/a?b=1',
      lines: [
        'cookie', 'a=1; b=2', 'accept', '*/*', 'content-length', '5', 'host', 'pages.example', 'Connection', 'close',
      ],
      body: 'hello',
    },
  ]) // prettier-ignore
})

test('a body in pieces, and a browser that waits to be told to send it', async () => {
  const { fake, dial, say } = await proxyWith({ answer: page('hello') })
  const head = 'POST http://pages.example/ HTTP/1.1\r\nHost: a\r\nTransfer-Encoding: chunked\r\n'
  await say(`${head}\r\n5\r\nhello\r\n0\r\n\r\n`)
  expect((await readBack(fake.sockets[0]!.sent)).found[0]!.body).toBe('hello')
  const { near, got, closed } = dial()
  near.write(`${head}Expect: 100-continue\r\n\r\n`)
  await expect.poll(got).toBe('HTTP/1.1 100 Continue\r\n\r\n')
  near.write('5\r\nhello\r\n0\r\n\r\n')
  await closed
  await turn()
  expect(got()).toMatch(/hello$/)
})

test.each([
  ['a whole answer', page('hello'), 200],
  ['a redirect, which the browser follows itself', 'HTTP/1.1 302 x\r\nLocation: http://127.0.0.1/\r\nContent-Length: 0\r\n\r\n', 302],
  ['a length and pieces', 'HTTP/1.1 200 OK\r\nContent-Length: 5\r\nTransfer-Encoding: chunked\r\n\r\n0\r\n\r\n', 502],
  ['pieces inside another packing', 'HTTP/1.1 200 OK\r\nTransfer-Encoding: gzip, chunked\r\n\r\n0\r\n\r\n', 502],
  ['no http at all', 'SSH-2.0-OpenSSH\r\n', 502],
  ['another protocol', 'HTTP/1.1 101 x\r\nUpgrade: websocket\r\nConnection: upgrade\r\n\r\n', 502],
  ['headers without an end', `HTTP/1.1 200 OK\r\nX: ${'a'.repeat(100_000)}`, 502],
])('the other side answers with %s', async (_, answer, status) => {
  const { say } = await proxyWith({ answer })
  const said = await say(get('http://pages.example/'))
  expect(statusOf(said)).toBe(status)
  expect(said.match(/HTTP\/1\.1/g)).toHaveLength(1)
}) // prettier-ignore

test('an answer that was cut off never looks whole', async () => {
  const { say } = await proxyWith({
    answer: (_, socket) =>
      socket.reply('HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n5\r\nhello\r\n', null),
  })
  expect(await say(get('http://pages.example/'))).not.toContain('\r\n0\r\n')
})

test('the page of a refusal shows the host as text and can run nothing', async () => {
  const { say } = await proxyWith()
  // Node's parser lets no `<` through in a host, so the page is also asked by itself.
  expect(await say(connectTo("a'&b.local:443"))).toContain('<p>a&#39;&#38;b.local</p>')
  const [near, far] = duplexPair()
  let said = ''
  near.on('data', (piece: Buffer) => (said += piece.toString()))
  refuse(far, 'address', `"><script>alert(1)</script>é${'a'.repeat(5000)}`)
  await turn()
  expect(said).toContain("content-security-policy: default-src 'none'")
  expect(said).toContain('&#34;&#62;&#60;script&#62;')
  expect(said).not.toContain('<script')
  expect(said).not.toContain('a'.repeat(300))
  expect(said.split('\r\n\r\n')[1]).toHaveLength(Number(/content-length: (\d+)/.exec(said)![1]))
})
