import { readdirSync, readFileSync } from 'node:fs'
import { duplexPair } from 'node:stream'
import { getCACertificates, setDefaultCACertificates, TLSSocket } from 'node:tls'
import { afterEach, expect, test, vi } from 'vitest'
import { NODE_DEPS } from '../../src/net/pinned-deps.ts'
import { pinnedRequest } from '../../src/net/pinned-client.ts'
import { testCert, testKey } from '../fixtures/tls.ts'
import { fakeNet, PUBLIC, RULE } from './pinned-helpers.ts'

// The real TLS greeting, over two streams in memory.
const trusted = getCACertificates('default')
afterEach(() => {
  setDefaultCACertificates(trusted)
  vi.unstubAllEnvs()
})

function server() {
  const [near, far] = duplexPair()
  const names: (string | false | null)[] = []
  const tls = new TLSSocket(far, { isServer: true, key: testKey, cert: testCert })
  let got = ''
  tls.on('error', () => {})
  tls.on('secure', () => names.push((tls as { servername?: string | false }).servername ?? null))
  tls.on('data', (piece: Buffer) => {
    got += piece.toString()
    if (got.endsWith('\r\n\r\n')) tls.write('HTTP/1.1 200 OK\r\ncontent-length: 5\r\n\r\nhello')
  })
  return { near: Object.assign(near, { remoteAddress: PUBLIC }), names, got: () => got }
}
/** `localhost` is the name on the test certificate; the made-up lookup leads it to a public address. */
async function ask(origin: string) {
  const { near, names, got } = server()
  const fake = fakeNet({ connect: () => Promise.resolve(near), secure: NODE_DEPS.secure })
  const work = pinnedRequest(
    { ...RULE, allow: 'typed_local', origin },
    { method: 'GET', path: '/' },
    new AbortController().signal,
    fake.net,
  )
  const said = await work.then(
    ({ body }) => new Response(body).text(),
    (error: { code: string }) => error.code,
  )
  return { said, names, got: got() }
}

test('a certificate nobody vouches for is refused before the request is sent', async () => {
  // The option in the code outweighs the setting that turns the check off.
  vi.stubEnv('NODE_TLS_REJECT_UNAUTHORIZED', '0')
  expect(await ask('https://pages.example')).toMatchObject({ said: 'tls', got: '' })
})

test('a trusted certificate counts for its own names only', async () => {
  setDefaultCACertificates([...trusted, testCert])
  expect(await ask('https://pages.example')).toMatchObject({ said: 'tls', got: '' })
  expect(await ask(`https://${PUBLIC}`)).toMatchObject({ said: 'tls', got: '' })
  expect(await ask('https://localhost')).toMatchObject({ said: 'hello', names: ['localhost'] })
  expect(await ask('https://localhost.')).toMatchObject({ said: 'hello', names: ['localhost'] })
  expect(await ask('https://127.0.0.1')).toMatchObject({ said: 'address' })
})

test('nothing but the pinned client and the proxy of desks and programs uses these connections, so none is made without the address rules', () => {
  const src = new URL('../../src/', import.meta.url)
  const users = readdirSync(src, { recursive: true, encoding: 'utf8' }).filter(
    (path) =>
      /\.[cm]?[jt]s$/.test(path) &&
      /pinned-deps|\bNODE_DEPS\b/.test(readFileSync(new URL(path, src), 'utf8')),
  )
  expect(users.sort()).toEqual([
    'net/pinned-client.ts',
    'net/pinned-deps.ts',
    // The same proxy, for the npm registry alone (decision 266, `agent-box/package-door.test.ts`).
    'start-server-coding.ts',
    // Looked at for RT.R3-11: the same, for connectors that are programs.
    'start-server-connector-programs.ts',
    // Looked at for R6-8: it hands them to `createDeskProxy`, which reaches the network only through `checkedConnect`.
    'start-server-desks.ts',
  ])
})
