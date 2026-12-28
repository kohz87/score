import { BlockList } from 'node:net'
import { duplexPair, type Duplex } from 'node:stream'
import { createDeskProxy, type DeskProxyDeps } from '../../../src/desks/proxy/desk-proxy.ts'
import type { HostEvent } from '../../../src/desks/proxy/seen-hosts.ts'
import { fakeNet, type FakeSocket } from '../../net/pinned-helpers.ts'

// A desk's browser and the web, both made of streams in memory. No connection is opened.

type NetParts = Parameters<typeof fakeNet>[0]

export interface Dialled {
  near: Duplex
  /** Everything that came back so far. */
  got: () => string
  closed: Promise<void>
}

export async function proxyWith(
  parts: NetParts &
    Partial<Omit<DeskProxyDeps, 'net'>> & {
      desk?: string
      lookup?: DeskProxyDeps['net']['lookup']
    } = {},
) {
  const { desk = 'builder', ownHosts = [], asked = () => true, allowPort = () => false } = parts
  const fake = fakeNet(parts)
  const events: HostEvent[] = []
  const doors = new Map<string, (socket: Duplex) => void>()
  const proxy = createDeskProxy({
    net: parts.lookup ? { ...fake.net, lookup: parts.lookup } : fake.net,
    ownHosts,
    asked,
    allowPort,
    ...(parts.now ? { now: parts.now } : {}),
    apps: parts.apps,
    serve: async (path, onConnection) => {
      doors.set(path, onConnection)
      return { close: async () => {} }
    },
  })
  proxy.onHost((event) => events.push(event))
  await proxy.listen(desk, `/made-up/${desk}`)
  const dial = (id = desk): Dialled => {
    const [near, far] = duplexPair()
    let got = ''
    near.on('data', (piece: Buffer) => (got += piece.toString('latin1')))
    near.on('error', () => {})
    // A pair in memory passes on the end, not that the other side was destroyed.
    const closed = new Promise<void>((resolve) => far.once('close', resolve))
    doors.get(`/made-up/${id}`)!(far)
    return { near, got: () => got, closed }
  }
  /** Sends some bytes and waits until the proxy has closed the connection. */
  const say = async (...pieces: (string | Buffer)[]): Promise<string> => {
    const { near, got, closed } = dial()
    for (const piece of pieces)
      near.write(typeof piece === 'string' ? Buffer.from(piece, 'latin1') : piece)
    await closed
    await turn()
    return got()
  }
  return { proxy, fake, events, dial, say, desk }
}

export const turn = () => new Promise<void>((resolve) => setImmediate(resolve))
export async function until(what: () => boolean): Promise<void> {
  for (let i = 0; !what(); i += 1) {
    if (i > 5000) throw new Error('It never came')
    await turn()
  }
}

export const connectTo = (authority: string) =>
  `CONNECT ${authority} HTTP/1.1\r\nHost: ${authority}\r\n\r\n`
export const get = (url: string, lines = '') =>
  `GET ${url} HTTP/1.1\r\nHost: ${/^\w+:\/\/([^/?#]*)/.exec(url)?.[1] ?? ''}\r\n${lines}\r\n`
export const statusOf = (answer: string) => Number(/^HTTP\/1\.1 (\d{3})/.exec(answer)?.[1] ?? 0)
export const sentTo = (sockets: FakeSocket[]) => sockets.map((socket) => socket.sent)

// The slow model of R3-6's test, on the system's own list of networks instead of whole numbers.
const inside4 = new BlockList()
const inside6 = new BlockList()
for (const row of `0.0.0.0/8 10.0.0.0/8 100.64.0.0/10 127.0.0.0/8 169.254.0.0/16 172.16.0.0/12 192.0.0.0/24 192.0.2.0/24
  192.88.99.0/24 192.168.0.0/16 198.18.0.0/15 198.51.100.0/24 203.0.113.0/24 224.0.0.0/4 240.0.0.0/4 168.63.129.16/32`.split(
  /\s+/,
))
  inside4.addSubnet(row.split('/')[0]!, Number(row.split('/')[1]), 'ipv4')
for (const row of '2001::/23 2001:db8::/32 3fff::/20'.split(' '))
  inside6.addSubnet(row.split('/')[0]!, Number(row.split('/')[1]), 'ipv6')
const world = new BlockList()
world.addSubnet('2000::', 3, 'ipv6')

/** Whether four bytes, or eight groups, are an address of the public internet. */
export const public4 = (bytes: readonly number[]) => !inside4.check(bytes.join('.'), 'ipv4')
export function public6(groups: readonly number[]): boolean {
  const v4 = (at: number) =>
    public4([groups[at]! >> 8, groups[at]! & 255, groups[at + 1]! >> 8, groups[at + 1]! & 255])
  const zeros = (to: number, from = 0) => groups.slice(from, to).every((one) => one === 0)
  if (zeros(6) || (zeros(5) && groups[5] === 0xffff)) return v4(6)
  if (groups[0] === 0x64 && groups[1] === 0xff9b && zeros(6, 2)) return v4(6)
  if (groups[0] === 0x2002) return v4(1)
  const text = groups.map((one) => one.toString(16)).join(':')
  return world.check(text, 'ipv6') && !inside6.check(text, 'ipv6')
}
