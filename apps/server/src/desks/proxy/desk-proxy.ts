import {
  createServer,
  request,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from 'node:http'
import type { Duplex } from 'node:stream'
import { parseAddress, type OwnAddress } from '../../net/address.ts'
import { canonicalHost, checkedConnect, type ConnectDeps } from '../../net/checked-connect.ts'
import { PinnedError } from '../../net/pinned-error.ts'
import type { AppWays } from '../app-ways.ts'
import type { DeskId, ScreenKind } from '../types.ts'
import { Link } from './link.ts'
import { refuse, type Refusal } from './refusals.ts'
import {
  bodyOf, linesOf, passedOn, readConnect, readPlain, sizeOf, type Asked, type PlainRequest,
} from './request-head.ts' // prettier-ignore
import type { HostEvent } from './seen-hosts.ts'
import { serveOnFile, type Serve } from './serve-on-file.ts'

export const LIMITS = {
  connections: 100,
  connectMs: 10_000,
  silenceMs: 5 * 60_000,
  headBytes: 32_768,
  /** Both directions together. A leak or a video must not fill the line. */
  dayBytes: 1_000_000_000,
} as const
const DAY = 86_400_000
/** How long an answer about Score's own names counts. */
const OWN_MS = 60_000
/** Open to a site that was opened with that port, besides 443 in a tunnel and 80 without one. */
const TYPED_PORTS = new Set([80, 8080, 8443])

export interface DeskProxyDeps {
  net: ConnectDeps
  /** Names and addresses under which a person reaches Score: `config.remote`'s, and the machine's own public name. */
  ownHosts: readonly string[]
  /** Whether a site was opened with this port. A site key is written as `hostKeyOf` does. */
  allowPort: (desk: DeskId, siteKey: string) => boolean
  /**
   * Whether an opened page asked for something there. The browser calls its maker by itself, whatever the switches say
   * (SPIKE-desk.md); that is refused before any lookup, and told to nobody. It may wait a moment for the page's word.
   */
  asked: (desk: DeskId, siteKey: string) => boolean | Promise<boolean>
  /** Desks for one app: they reach that app and nothing else, and none of the rules for the web is asked for them. */
  apps?: Pick<AppWays, 'isFor' | 'connect'> | undefined
  now?: () => number
  serve?: Serve
}

export interface DeskProxy {
  /** What it may reach is fixed here, by what runs in it: nothing that changes later opens it (LD-24). */
  listen(desk: DeskId, socketPath: string, kind?: ScreenKind): Promise<void>
  /** Every connection of the desk is closed, and none comes after. */
  close(desk: DeskId): Promise<void>
  /** Hosts that were reached; never those that were refused. */
  onHost(listener: (event: HostEvent) => void): void
}

interface Desk {
  id: DeskId
  /** Any program of a desktop could ask, so it has no way to the web at all, only to its app. */
  reaches: 'web' | 'app' | 'nothing'
  closed: boolean
  links: Map<Duplex, Link>
  http: Server
  serving: Promise<{ close(): Promise<void> }>
}

/** The only way out of a desk: to public addresses, never to this computer, its network or Score (RT.R6-4). */
export function createDeskProxy(deps: DeskProxyDeps): DeskProxy {
  const { now = Date.now, serve = serveOnFile } = deps
  const own = ownHosts(deps.ownHosts, deps.net, now)
  const net: ConnectDeps = {
    lookup: deps.net.lookup,
    connect: deps.net.connect,
    ownAddresses: async () => [...(await deps.net.ownAddresses()), ...(await own.addresses())],
  }
  const desks = new Map<DeskId, Desk>()
  // Kept when a desk goes off: one that comes back the same day has not got another gigabyte.
  const moved = new Map<DeskId, { day: number; bytes: number }>()
  const listeners: ((event: HostEvent) => void)[] = []
  const tell = (event: HostEvent) => listeners.forEach((listener) => listener(event))

  function movedToday(id: DeskId): { day: number; bytes: number } {
    const day = Math.floor(now() / DAY)
    let today = moved.get(id)
    if (today?.day !== day) moved.set(id, (today = { day, bytes: 0 }))
    return today
  }

  /** Why this is refused before anything is looked up, or null. */
  async function refusal(desk: Desk, asked: Asked, tunnel: boolean): Promise<Refusal | null> {
    const { host, port } = asked
    const schemes = !tunnel || port === 80 ? ['http'] : port === 443 ? ['https'] : ['https', 'http']
    const keys = schemes.map((scheme) => `${scheme}://${host}:${port}`)
    if (!(await Promise.all(keys.map((key) => deps.asked(desk.id, key)))).includes(true))
      return 'unasked'
    const name = canonicalHost(host)
    if (name === null || own.names.has(name)) return 'address'
    const open = port === (tunnel ? 443 : 80)
    if (!open && !(TYPED_PORTS.has(port) && keys.some((key) => deps.allowPort(desk.id, key))))
      return 'port'
    return movedToday(desk.id).bytes >= LIMITS.dayBytes ? 'day' : null
  }

  /** A browser can be lent an app while it is on; it never gets the web instead of one. */
  const onlyApp = (desk: Desk) => desk.reaches === 'app' || deps.apps?.isFor(desk.id) === true

  /** Told to nobody: it is no host that was reached. */
  async function reachApp(desk: Desk, link: Link, asked: Asked) {
    const far = await deps.apps!.connect(desk.id, asked).catch(() => null)
    if (!far) return void (link.signal.aborted || refuse(link.client, 'network', asked.host))
    link.hold(far)
    return link.signal.aborted ? undefined : far
  }

  /** The connection to the web, or null when the browser got its answer already. */
  async function reach(desk: Desk, link: Link, asked: Asked, tunnel: boolean) {
    if (desk.reaches === 'nothing') return void refuse(link.client, 'unasked', asked.host)
    if (onlyApp(desk)) return reachApp(desk, link, asked)
    const why = await refusal(desk, asked, tunnel)
    if (link.signal.aborted) return
    if (why) return void refuse(link.client, why, asked.host)
    try {
      const rule = { allow: 'public', connectMs: LIMITS.connectMs } as const
      const far = await checkedConnect(asked, rule, link.signal, net)
      link.hold(far)
      if (link.signal.aborted) return
      // Without the brackets of an IPv6 address and the dot at the end.
      link.host = canonicalHost(asked.host)!
      tell({ desk: desk.id, host: link.host, kind: 'reached' })
      return far
    } catch (error) {
      if (link.signal.aborted) return
      const code = error instanceof PinnedError ? error.code : 'network'
      refuse(link.client, code === 'address' || code === 'timeout' ? code : 'network', asked.host)
    }
  }

  async function tunnel(desk: Desk, link: Link, message: IncomingMessage, first: Buffer) {
    const asked = readConnect(message)
    if (!asked) return refuse(link.client, 'request')
    const leave = () => link.end()
    link.client.once('close', leave)
    const far = await reach(desk, link, asked, true)
    if (!far) return
    link.client.off('close', leave)
    link.client.write('HTTP/1.1 200 Connection established\r\n\r\n')
    if (first.length > 0 && link.move(first.length)) far.write(first)
    link.join(far)
  }

  async function plain(desk: Desk, link: Link, message: IncomingMessage, answer: ServerResponse) {
    const asked = readPlain(message)
    if (!asked) return refuse(link.client, 'request')
    link.client.once('close', () => link.end())
    const far = await reach(desk, link, asked, false)
    if (!far) return
    if (message.headers.expect !== undefined) answer.writeContinue()
    send(link, far, asked, message, answer)
  }

  /** The connection's one request. Null: there was one before it, and then neither goes on. */
  function first(desk: Desk, socket: Duplex): Link | null {
    const link = desk.links.get(socket)
    if (link && !link.used) {
      link.used = true
      return link
    }
    link?.end()
    return null
  }

  function httpFor(desk: () => Desk): Server {
    const http = createServer({
      maxHeaderSize: LIMITS.headBytes,
      insecureHTTPParser: false,
      // Judged in request-head.ts, so that every request passes `first`.
      requireHostHeader: false,
    })
    // Node drops headers after the 2000th without a word. The size is the limit.
    http.maxHeadersCount = 0
    const take = (message: IncomingMessage, answer: ServerResponse) => {
      const link = first(desk(), message.socket)
      if (link) plain(desk(), link, message, answer).catch(() => link.end())
    }
    http.on('request', take)
    http.on('checkContinue', take)
    http.on('checkExpectation', (message: IncomingMessage) => {
      const link = first(desk(), message.socket)
      if (link) refuse(link.client, 'request')
    })
    http.on('connect', (message: IncomingMessage, socket: Duplex, head: Buffer) => {
      const link = first(desk(), socket)
      if (link) tunnel(desk(), link, message, head).catch(() => link.end())
    })
    http.on('clientError', (error: NodeJS.ErrnoException, socket: Duplex) => {
      const link = first(desk(), socket)
      if (link) refuse(socket, error.code === 'HPE_HEADER_OVERFLOW' ? 'head' : 'request')
    })
    return http
  }

  function accept(desk: Desk, socket: Duplex): void {
    if (desk.closed) return void socket.destroy()
    const full = desk.links.size >= LIMITS.connections
    const link: Link = new Link(socket, {
      silenceMs: LIMITS.silenceMs,
      mayMove: (bytes) => onlyApp(desk) || (movedToday(desk.id).bytes += bytes) <= LIMITS.dayBytes,
      gone: () => {
        desk.links.delete(socket)
        if (link.host !== null)
          tell({ desk: desk.id, host: link.host, kind: 'ended', bytes: link.bytes })
      },
    })
    desk.links.set(socket, link)
    if (full) refuse(socket, 'busy')
    else desk.http.emit('connection', socket)
  }

  async function close(id: DeskId): Promise<void> {
    const desk = desks.get(id)
    if (!desk) return
    desk.closed = true
    desks.delete(id)
    for (const link of desk.links.values()) link.end()
    await desk.serving.then(
      (serving) => serving.close(),
      () => {},
    )
  }

  return {
    async listen(id, socketPath, kind = 'browser') {
      await close(id)
      const desk: Desk = {
        id,
        reaches: deps.apps?.isFor(id) ? 'app' : kind === 'desktop' ? 'nothing' : 'web',
        closed: false,
        links: new Map(),
        http: httpFor(() => desk),
        serving: serve(socketPath, (socket) => accept(desk, socket)),
      }
      desks.set(id, desk)
      try {
        await desk.serving
      } catch (error) {
        if (desks.get(id) === desk) desks.delete(id)
        throw error
      }
    },
    close,
    onHost: (listener) => void listeners.push(listener),
  }
}

/** The request written anew, from what was understood, and its answer the same way. */
function send(
  link: Link,
  far: Duplex,
  asked: PlainRequest,
  message: IncomingMessage,
  answer: ServerResponse,
): void {
  // prettier-ignore
  const out = request({
    method: asked.method,
    path: asked.path,
    createConnection: () => far,
    setHost: false,
    maxHeaderSize: LIMITS.headBytes,
    insecureHTTPParser: false,
  })
  out.maxHeadersCount = 0
  for (const [name, values] of asked.lines) out.setHeader(name, values)
  const fail = () => {
    if (answer.headersSent || link.client.writableEnded) link.end()
    else refuse(link.client, 'network', asked.host)
  }
  let replied = false
  out.on('error', fail)
  // An answer that changes the protocol ends the request without an error.
  out.once('close', () => void (replied || fail()))
  out.on('response', (reply) => {
    replied = true
    const lines = linesOf(reply.rawHeaders)
    // Read in two ways, or packed in a way the browser would no longer be told of.
    if (bodyOf(lines) === null) return fail()
    const passed = passedOn(lines)
    if (!link.move(sizeOf(passed))) return
    try {
      answer.sendDate = false
      for (const [name, values] of passed) answer.setHeader(name, values)
      answer.setHeader('connection', 'close')
      answer.writeHead(reply.statusCode ?? 502)
    } catch {
      return link.end()
    }
    // Cut off by the other side: the browser must not take it for the whole.
    reply.on('error', () => link.end())
    answer.once('finish', () => link.client.end(() => link.client.destroy()))
    link.pass(reply, answer)
  })
  if (link.move(asked.path.length + sizeOf(asked.lines))) link.pass(message, out)
}

/** Score's own names, and the addresses behind them: another name for the same address is Score too. */
function ownHosts(hosts: readonly string[], net: ConnectDeps, now: () => number) {
  const names = new Set<string>()
  const typed: OwnAddress[] = []
  const whole = (address: string): OwnAddress => ({
    address,
    prefix: parseAddress(address)?.length === 4 ? 32 : 128,
  })
  for (const host of hosts) {
    const bare = host.replace(/^\[|\]$/g, '')
    const name = parseAddress(bare) ? bare : URL.parse(`http://${host}`)?.hostname
    const known = canonicalHost(name ?? '')
    // Left out in silence, it would be a way in.
    if (known === null) throw new Error("One of Score's own names can't be read")
    if (parseAddress(known)) typed.push(whole(known))
    else names.add(known)
  }
  const found = new Map<string, OwnAddress[]>()
  let asked: { at: number; work: Promise<unknown> } | null = null
  const ask = (name: string) =>
    net.lookup(name).then(
      (all) =>
        found.set(
          name,
          all.map((one) => whole(one.address)),
        ),
      // What it was before still counts.
      () => {},
    )
  return {
    names,
    async addresses(): Promise<OwnAddress[]> {
      if (!asked || now() - asked.at >= OWN_MS || now() < asked.at)
        asked = { at: now(), work: Promise.all([...names].map(ask)) }
      await asked.work
      return [...typed, ...[...found.values()].flat()]
    },
  }
}
