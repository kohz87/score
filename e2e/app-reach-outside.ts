import { chromium, type BrowserContext } from '@playwright/test'
import { createSocket, type Socket as UdpSocket } from 'node:dgram'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs' // prettier-ignore
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { createServer as createSecureServer } from 'node:https'
import type { AddressInfo, Server, Socket } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { testCert, testKey } from '../apps/server/test/fixtures/tls.ts'

/**
 * RT.U3-1: a stand-in for everything outside, on 127.0.0.1, and a browser that knows nothing else. Every name is asked of
 * the stand-in's DNS (over HTTPS, the only kind a browser can be sent to by its settings, and then it asks no other); it
 * knows `*.outside.invalid` and answers for any other that it doesn't exist. `.invalid` exists nowhere, by RFC 6761.
 */
export type Arrival = 'dns' | 'tcp' | 'request' | 'udp'
export interface Hit {
  by: Arrival
  way: string
}
/** The addresses of one way. */
export interface To {
  http: string
  https: string
  ws: string
  /** `name:port`, for UDP and for TCP. */
  udp: string
  tcp: string
  name: string
  udpPort: number
}

const DOMAIN = '.outside.invalid'
/** The answer to one DNS question: 127.0.0.1 for a name of the stand-in's. */
function answer(question: Buffer): { name: string; reply: Buffer } {
  const labels: string[] = []
  let at = 12
  while (question[at]) {
    labels.push(question.toString('latin1', at + 1, at + 1 + question[at]!))
    at += question[at]! + 1
  }
  const name = labels.join('.').toLowerCase()
  const isAddress = question.readUInt16BE(at + 1) === 1
  const known = name.endsWith(DOMAIN)
  const head = Buffer.alloc(12)
  question.copy(head, 0, 0, 2)
  head.writeUInt16BE(known ? 0x8180 : 0x8183, 2)
  head.writeUInt16BE(1, 4)
  head.writeUInt16BE(known && isAddress ? 1 : 0, 6)
  const record = Buffer.from([0xc0, 12, 0, 1, 0, 1, 0, 0, 0, 60, 0, 4, 127, 0, 0, 1])
  const asked = question.subarray(12, at + 5)
  return { name, reply: Buffer.concat([head, asked, ...(known && isAddress ? [record] : [])]) }
}

const bodyOf = async (request: IncomingMessage) => {
  const parts: Buffer[] = []
  for await (const part of request) parts.push(part as Buffer)
  return Buffer.concat(parts)
}

async function outside() {
  const hits: Hit[] = []
  const names = new Set<string>()
  const sockets = new Set<Socket>()
  const servers: (Server | UdpSocket)[] = []
  const hold = async (server: Server) => {
    servers.push(server)
    server.on('connection', (socket: Socket) => {
      sockets.add(socket)
      socket.on('close', () => sockets.delete(socket)).on('error', () => undefined)
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    return (server.address() as AddressInfo).port
  }
  const secure = { cert: testCert, key: testKey }
  const dnsPort = await hold(
    createSecureServer(secure, async (request, response) => {
      const inAddress = new URL(request.url!, 'https://x').searchParams.get('dns') ?? ''
      const asked = request.method === 'POST' ? await bodyOf(request) : Buffer.from(inAddress, 'base64url') // prettier-ignore
      const { name, reply } = answer(asked)
      names.add(name)
      const way = name.endsWith(DOMAIN) && name.slice(0, -DOMAIN.length).split('.').at(-1)
      if (way) hits.push({ by: 'dns', way })
      response.setHeader('Content-Type', 'application/dns-message')
      response.end(reply)
    }),
  )

  /** Listeners of its own for each way, so that what arrives can be nobody else's. */
  async function to(way: string): Promise<To> {
    const hit = (by: Arrival) => hits.push({ by, way })
    const respond = (request: IncomingMessage, response: ServerResponse) => {
      hit('request')
      const isScript = request.url?.endsWith('.js')
      response.setHeader('Access-Control-Allow-Origin', '*')
      response.setHeader('Content-Type', isScript ? 'text/javascript' : 'text/html')
      response.end(isScript ? '' : '<p>Outside</p>')
    }
    const ports: number[] = []
    for (const server of [createServer(respond), createSecureServer(secure, respond)]) {
      server.on('connection', () => hit('tcp'))
      server.on('upgrade', (_, socket) => {
        hit('request')
        socket.destroy()
      })
      ports.push(await hold(server))
    }
    const udp = createSocket('udp4').on('message', () => hit('udp'))
    servers.push(udp)
    await new Promise<void>((resolve) => udp.bind(0, '127.0.0.1', resolve))
    const name = `${way}${DOMAIN}`
    return {
      http: `http://${name}:${ports[0]}`,
      https: `https://${name}:${ports[1]}`,
      ws: `ws://${name}:${ports[0]}`,
      udp: `${name}:${udp.address().port}`,
      tcp: `${name}:${ports[0]}`,
      name,
      udpPort: udp.address().port,
    }
  }
  return {
    hits,
    /** Every name the browser asked for, of the stand-in's or not. */
    names,
    dnsPort,
    to,
    close: () => {
      for (const socket of sockets) socket.destroy()
      for (const server of servers) server.close()
    },
  }
}

/** Playwright's own list, which a list of ours replaces, and the names WebRTC would tell the local network. */
const OFF = [
  'WebRtcHideLocalIpsWithMdns',
  'AvoidUnnecessaryBeforeUnloadCheckSync',
  'DestroyProfileOnBrowserClose',
  'DialMediaRouteProvider',
  'GlobalMediaControls',
  'HttpsUpgrades',
  'LensOverlay',
  'MediaRouter',
  'PaintHolding',
  'ThirdPartyStoragePartitioning',
  'Translate',
  'OptimizationHints',
]

/** The whole Chromium with the stand-in as its internet, and a script in place of the program that opens `mailto:`. */
export async function outsideWithBrowser(mayOpenPrograms: string) {
  const out = await outside()
  const folder = mkdtempSync(join(tmpdir(), 'app-reach-'))
  const programs = join(folder, 'bin')
  const openedFile = join(folder, 'opened')
  const profile = join(folder, 'profile')
  mkdirSync(programs)
  mkdirSync(profile)
  for (const program of ['xdg-open', 'xdg-email', 'xdg-settings']) {
    writeFileSync(
      join(programs, program),
      `#!/bin/sh\ncase "$1" in *:*) printf '%s\\n' "$1" >> '${openedFile}';; esac\n`,
    )
    chmodSync(join(programs, program), 0o755)
  }
  writeFileSync(
    join(profile, 'Local State'),
    JSON.stringify({
      dns_over_https: { mode: 'secure', templates: `https://127.0.0.1:${out.dnsPort}/dns-query` },
    }),
  )
  // Without it the browser asks the person first, and a program would never be started from the control either.
  mkdirSync(join(profile, 'Default'))
  writeFileSync(
    join(profile, 'Default', 'Preferences'),
    JSON.stringify({
      protocol_handler: { allowed_origin_protocol_pairs: { [mayOpenPrograms]: { tel: true } } },
    }),
  )
  const context: BrowserContext = await chromium.launchPersistentContext(profile, {
    channel: 'chromium',
    ignoreHTTPSErrors: true,
    env: { ...(process.env as Record<string, string>), PATH: `${programs}:${process.env.PATH}` },
    args: [
      // WebRTC asks with a dot at the end.
      `--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE *${DOMAIN} , EXCLUDE *${DOMAIN}. , EXCLUDE 127.0.0.1`,
      `--disable-features=${OFF.join(',')}`,
      '--ignore-certificate-errors',
      '--no-proxy-server',
      '--allow-loopback-in-peer-connection',
      '--use-fake-device-for-media-stream',
    ],
  })
  return {
    ...out,
    context,
    /** What was handed to other programs so far. */
    opened: () =>
      existsSync(openedFile) ? readFileSync(openedFile, 'utf8').trim().split('\n') : [],
    close: async () => {
      await context.close()
      out.close()
      rmSync(folder, { recursive: true, force: true })
    },
  }
}
export type OutsideWithBrowser = Awaited<ReturnType<typeof outsideWithBrowser>>
