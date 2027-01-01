import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { request as httpRequest } from 'node:http'
import { request as httpsRequest } from 'node:https'
import { connect as netConnect, createServer, type AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { connect as tlsConnect, type TLSSocket } from 'node:tls'
import type { FastifyInstance } from 'fastify'
import { afterEach, expect, vi } from 'vitest'
import { loadConfig } from '../src/config.ts'
import { certificateFiles } from '../src/network-door/certificate.ts'
import { originAt, writeSettings } from '../src/network-door/settings.ts'
import { startServer } from '../src/start-server.ts'
import { namedCert, namedKey } from './fixtures/tls.ts'
import { unlimited } from './unlimited-authority.ts'

// Made-up addresses of the network door, each answered by a loopback address of its own. No test touches a real network.
export const HOME = '192.168.1.20'
export const OTHER = '192.168.1.21'
export const NAMED = 'score-named.example.ts.net'
export const LOOPBACK: Record<string, string> = {
  [HOME]: '127.0.0.2',
  [OTHER]: '127.0.0.3',
  [NAMED]: '127.0.0.4',
}

export const cleanup: (() => Promise<unknown> | void)[] = []
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close()
})

export function folder(): string {
  const dir = mkdtempSync(join(tmpdir(), 'score-network-door-'))
  cleanup.push(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

const openssl = (...args: string[]) => execFileSync('openssl', args, { stdio: 'ignore' })
const NEW_KEY = [
  'req',
  '-x509',
  '-newkey',
  'ec',
  '-pkeyopt',
  'ec_paramgen_curve:prime256v1',
  '-nodes',
]

/** A made-up authority where the launcher would put the real one; without limits it is one from before decision 280, and `without` leaves out one of them. */
export function authorize(home: string, limits = true, without: string | RegExp = /$^/): void {
  mkdirSync(join(home, 'tls'), { recursive: true })
  if (!limits) return unlimited(join(home, 'tls'))
  const config = join(home, 'tls', 'made-up.cnf')
  const own = 'permitted;email:nobody.invalid,permitted;dirName:holder'
  writeFileSync(
    config,
    `[req]
distinguished_name=req
string_mask=utf8only
[holder]
CN=Score server
[limits]
basicConstraints=critical,CA:TRUE
extendedKeyUsage=serverAuth
nameConstraints=critical,${own},permitted;IP:192.168.0.0/255.255.0.0
`.replace(without, ''),
  )
  openssl(
    ...[...NEW_KEY, '-days', '30', '-subj', '/CN=made-up authority'],
    ...['-config', config, '-extensions', 'limits'],
    ...['-keyout', join(home, 'tls', 'ca.key'), '-out', join(home, 'tls', 'ca.crt')],
  )
}

/** A made-up certificate where the launcher would put the real one. */
export function certify(home: string, host: string, days = 30, names = `IP:${host}`): void {
  const files = certificateFiles(home, host)
  mkdirSync(dirname(files.cert), { recursive: true })
  if (host === NAMED) {
    writeFileSync(files.cert, namedCert)
    writeFileSync(files.key, namedKey)
    return
  }
  const [ca, key] = [join(home, 'tls', 'ca.crt'), join(home, 'tls', 'ca.key')]
  if (!existsSync(ca)) authorize(home)
  openssl(
    ...[...NEW_KEY, '-CA', ca, '-CAkey', key, '-days', String(days), '-subj', '/CN=made-up'],
    ...['-addext', `subjectAltName=${names}`, '-addext', 'basicConstraints=critical,CA:FALSE'],
    ...['-keyout', files.key, '-out', files.cert],
  )
}

export async function freePort(): Promise<number> {
  const probe = createServer()
  await new Promise<void>((resolve) => probe.listen(0, '127.0.0.1', resolve))
  const { port } = probe.address() as AddressInfo
  await new Promise((resolve) => probe.close(resolve))
  return port
}

export interface Answer {
  status: number
  headers: Record<string, string | string[] | undefined>
  body: string
  fingerprint: string | undefined
}

/** A request as a browser at `host` sends it; `headers` may forge all of it. */
export function ask(
  host: string,
  port: number,
  path: string,
  options: {
    method?: string
    headers?: Record<string, string>
    body?: unknown
    plain?: boolean
  } = {},
): Promise<Answer> {
  const { method = 'GET', headers = {}, body, plain = false } = options
  const text = body === undefined ? undefined : JSON.stringify(body)
  return new Promise((resolve, reject) => {
    const request = (plain ? httpRequest : httpsRequest)(
      {
        ...{ host: LOOPBACK[host], port, path, method, agent: false },
        ...{ rejectUnauthorized: false, ...(host === NAMED ? { servername: host } : {}) },
        headers: {
          host: `${host}:${port}`,
          ...(text === undefined ? {} : { 'content-type': 'application/json' }),
          ...headers,
        },
      },
      (response) => {
        const socket = response.socket as TLSSocket
        const fingerprint = plain ? undefined : socket.getPeerCertificate().fingerprint256
        let all = ''
        response.on('data', (chunk: Buffer) => (all += chunk.toString()))
        response.on('end', () =>
          resolve({
            ...{ status: response.statusCode ?? 0, headers: response.headers, body: all },
            fingerprint,
          }),
        )
      },
    )
    request.on('error', reject)
    request.end(text)
  })
}

/** What comes back for these very bytes, until the other side ends or it was told all. Several requests may be in them. */
export function raw(host: string, port: number, text: string, plain = false): Promise<string> {
  return new Promise((resolve, reject) => {
    const at = { host: LOOPBACK[host]!, port }
    const socket = plain ? netConnect(at) : tlsConnect({ ...at, rejectUnauthorized: false })
    let all = ''
    socket.on('error', reject)
    socket.on('data', (chunk: Buffer) => {
      all += chunk.toString('latin1')
      if (all.includes('text/event-stream')) socket.destroy()
    })
    socket.on('close', () => resolve(all))
    socket.write(text)
  })
}

export const web = (host: string, port: number) => ({
  origin: originAt(host, port),
  'x-score-client': 'web',
})

/** A made-up Score in local mode with its door, and what is on this "computer" now. */
export async function scoreWithDoor(
  hosts: string[],
  { certified = hosts, present = hosts }: { certified?: string[]; present?: string[] } = {},
) {
  const dir = folder()
  const home = join(dir, 'home')
  const webDirectory = join(dir, 'web')
  mkdirSync(join(webDirectory, 'assets'), { recursive: true })
  mkdirSync(home)
  writeFileSync(join(webDirectory, 'index.html'), '<html><div id="root"></div></html>')
  writeFileSync(join(webDirectory, 'assets', 'app.js'), 'export {}')
  const port = await freePort()
  for (const host of certified) certify(home, host)
  if (hosts.length) writeSettings(home, { port, hosts })
  const here = new Set(present)
  const server = await startServer(
    loadConfig({ SCORE_HOME: home, SCORE_MODE: 'fake', SCORE_SERVE_WEB: '1' }),
    {
      ...{ logger: false, webDirectory },
      listen: (app) => app.listen({ port: 0, host: '127.0.0.1' }),
      networkDoor: {
        everyMs: 40,
        addressesOf: (host) => (here.has(host) ? [LOOPBACK[host]!] : []),
      },
    },
  )
  let closed = false
  const close = async () => {
    if (!closed) await server.close()
    closed = true
  }
  cleanup.push(close)
  const isOpen = (host: string) =>
    ask(host, port, '/api/health').then(
      ({ status }) => status === 200,
      () => false,
    )
  const until = (host: string, open = true) =>
    vi.waitFor(async () => expect(await isOpen(host)).toBe(open), { timeout: 8_000, interval: 40 })
  for (const host of present.filter((one) => certified.includes(one) && hosts.includes(one)))
    await until(host)
  return { server, app: server.app, home, port, here, until, isOpen, close }
}

/** Pairs a browser at this address and gives back its cookie. */
export async function pairAt(app: FastifyInstance, host: string, port: number): Promise<string> {
  const token = app.pairing.createToken(originAt(host, port))
  const answer = await ask(host, port, '/api/session/pair', {
    ...{ method: 'POST', headers: web(host, port), body: { token } },
  })
  expect(answer.status).toBe(204)
  return String(answer.headers['set-cookie']).split(';')[0]!
}

/** Pairs a browser of this computer, as always. */
export async function pairHere(app: FastifyInstance): Promise<string> {
  const answer = await app.inject({
    ...{ method: 'POST', url: '/api/session/pair', headers: { 'x-score-client': 'web' } },
    payload: { token: app.pairing.createToken() },
  })
  expect(answer.statusCode).toBe(204)
  return String(answer.headers['set-cookie']).split(';')[0]!
}
