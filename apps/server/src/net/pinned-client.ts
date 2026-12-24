import { request as httpRequest, type IncomingMessage } from 'node:http'
import type { Duplex } from 'node:stream'
import { addressKind, isNeighbour, parseAddress, type AddressKind } from './address.ts'
import { NODE_DEPS, type PinnedDeps } from './pinned-deps.ts'
import { PinnedError } from './pinned-error.ts'

export { PinnedError, type PinnedErrorCode } from './pinned-error.ts'
export type { ConnectTo, LookupAll, PinnedDeps, PinnedSocket, SecureOn } from './pinned-deps.ts'

export interface PinnedRule {
  /** `typed_local`: an address a person entered and marked as local. `inside`: the same, and not a public one. */
  allow: 'public' | 'typed_local' | 'inside'
  /** Scheme, host and port as the URL parser writes them; the port may be left out. Any other spelling is refused. */
  origin: string
  maxBytes: number
  /** Looking the name up, connecting and the TLS greeting together. */
  connectMs: number
  /** From sending the request until the head of the answer. */
  firstByteMs: number
  /** Between two pieces of the body, while somebody reads it. */
  idleMs: number
  /** From the call until the end of the body. Null: no such limit. */
  totalMs: number | null
}

export interface PinnedRequest {
  method: 'GET' | 'POST' | 'DELETE'
  /** Path and query, from the first slash on. */
  path: string
  headers?: Readonly<Record<string, string>>
  body?: string | Uint8Array
}

/** Whoever gets one reads `body` to the end or cancels it: that closes the connection. */
export interface PinnedResponse {
  status: number
  headers: Headers
  body: ReadableStream<Uint8Array>
}

const HEADER_MAX_BYTES = 32_768
/** A name with many addresses must not make Score knock on all of them. */
const MAX_TRIES = 4

const ALLOWED: Record<PinnedRule['allow'], ReadonlySet<AddressKind>> = {
  public: new Set(['public']),
  // Not `link_local`: a cloud machine's credentials are handed out there, at more addresses than any list knows.
  typed_local: new Set(['public', 'loopback', 'private', 'shared']),
  inside: new Set(['loopback', 'private', 'shared']),
}
const INSIDE_NAME = /(?:^|\.)(?:localhost|local|internal)$/

/** What this client says itself, or what would change how the message is read. */
const OWN_HEADER =
  /^(?:host|connection|accept-encoding|content-length|transfer-encoding|upgrade|expect|te|trailer|keep-alive|proxy-.*)$/i

interface Target {
  secure: boolean
  /** Without brackets and without the dot at the end. */
  name: string
  hostHeader: string
  port: number
  /** The bytes, when the host is written as an address. */
  address: Uint8Array | null
}

function readOrigin(origin: string): Target | null {
  const [, scheme, host, port] = /^(https?):\/\/([^/?#@\\]+?)(?::(\d{1,5}))?$/.exec(origin) ?? []
  const url = URL.parse(origin)
  // The parser turns `0x7f.1`, full-width digits and the like into an address. What was written must be that already.
  if (!url || !host || url.hostname !== host) return null
  const secure = scheme === 'https'
  const name = host.replace(/^\[|\]$/g, '').replace(/\.$/, '')
  const number = port === undefined ? (secure ? 443 : 80) : Number(port)
  if (name === '' || number === 0) return null
  return { secure, name, hostHeader: url.host, port: number, address: parseAddress(name) }
}

/** The addresses to try, each one checked. One that isn't allowed refuses the name as a whole. */
async function checkedAddresses(rule: PinnedRule, target: Target, deps: PinnedDeps) {
  const texts = target.address
    ? [target.name]
    : (await deps.lookup(target.name)).map(({ address }) => address)
  if (texts.length === 0) throw new PinnedError('network')
  // `public` means elsewhere; an address a person typed may be next door.
  const own = rule.allow === 'public' ? deps.ownAddresses() : []
  return texts.map((text) => {
    const bytes = parseAddress(text)
    if (!bytes || !ALLOWED[rule.allow].has(addressKind(bytes)) || isNeighbour(bytes, own))
      throw new PinnedError('address')
    return { text, bytes }
  })
}

/** Closes the socket when the request ends, and keeps a late error of it from being nobody's. */
function hold<S extends Duplex>(socket: S, signal: AbortSignal): S {
  socket.on('error', () => {})
  if (signal.aborted) socket.destroy()
  else signal.addEventListener('abort', () => socket.destroy(), { once: true })
  signal.throwIfAborted()
  return socket
}

async function open(rule: PinnedRule, target: Target, deps: PinnedDeps, signal: AbortSignal) {
  const addresses = await checkedAddresses(rule, target, deps)
  for (const { text, bytes } of addresses.slice(0, MAX_TRIES)) {
    signal.throwIfAborted()
    const found = await deps.connect({ address: text, port: target.port }, signal).catch(() => null)
    if (!found) continue
    const socket = hold(found, signal)
    // Checked before the TLS greeting, which already holds the name.
    const remote = parseAddress(socket.remoteAddress ?? '')
    if (!remote || Buffer.compare(remote, bytes) !== 0) throw new PinnedError('address')
    return target.secure ? hold(await deps.secure(socket, target.name, signal), signal) : socket
  }
  throw new PinnedError('network')
}

function send(socket: Duplex, target: Target, req: PinnedRequest): Promise<IncomingMessage> {
  const headers: Record<string, string> = { host: target.hostHeader }
  for (const [name, value] of Object.entries(req.headers ?? {}))
    if (!OWN_HEADER.test(name)) headers[name] = value
  headers['accept-encoding'] = 'identity'
  if (req.body !== undefined || req.method === 'POST')
    headers['content-length'] = String(Buffer.byteLength(req.body ?? ''))
  return new Promise((resolve, reject) => {
    // A connection of its own and no agent: nothing is kept or shared, and no proxy setting is read.
    const outgoing = httpRequest({
      method: req.method,
      path: req.path,
      headers,
      setHost: false,
      createConnection: () => socket,
      maxHeaderSize: HEADER_MAX_BYTES,
      insecureHTTPParser: false,
    })
    // Node drops headers after the 2000th without a word, and the encoding could be one of them. The size is the limit.
    outgoing.maxHeadersCount = 0
    outgoing.on('error', reject)
    outgoing.on('close', () => reject(new Error('Closed without an answer')))
    outgoing.on('response', resolve)
    outgoing.end(req.body)
  })
}

function readHead(message: IncomingMessage, maxBytes: number): Headers {
  const headers = new Headers()
  for (let i = 0; i + 1 < message.rawHeaders.length; i += 2)
    headers.append(message.rawHeaders[i]!, message.rawHeaders[i + 1]!)
  // Nothing is unpacked here, so an answer that is packed anyway could grow behind the limit.
  if (!/^(?:identity)?$/i.test(headers.get('content-encoding') ?? ''))
    throw new PinnedError('network')
  if (!/^(?:chunked)?$/i.test(headers.get('transfer-encoding') ?? ''))
    throw new PinnedError('network')
  if (Number(headers.get('content-length') ?? 0) > maxBytes) throw new PinnedError('too_large')
  return headers
}

/** The time limits and the end of one request. Whatever ends it closes its sockets. */
class Watch {
  readonly #own = new AbortController()
  readonly #total: NodeJS.Timeout | undefined
  readonly #stopped: Promise<never>
  readonly signal: AbortSignal

  constructor(given: AbortSignal, totalMs: number | null) {
    this.signal = AbortSignal.any([given, this.#own.signal])
    this.#stopped = new Promise((_, reject) => {
      this.signal.addEventListener('abort', () => reject(this.signal.reason), { once: true })
    })
    this.#stopped.catch(() => clearTimeout(this.#total))
    if (totalMs !== null) this.#total = setTimeout(() => this.#late(), totalMs)
  }

  #late(): void {
    this.end(new PinnedError('timeout'))
  }

  end(reason?: unknown): void {
    this.#own.abort(reason)
  }

  /** Raced against the end, so a stop also counts when the other side of `work` doesn't notice it. */
  async within<T>(ms: number, work: Promise<T>): Promise<T> {
    const timer = setTimeout(() => this.#late(), ms)
    try {
      return await Promise.race([this.#stopped, work])
    } catch (error) {
      // The reason is the caller's own or a PinnedError. Of anything else no word is kept.
      if (this.signal.aborted) throw this.signal.reason
      throw error instanceof PinnedError ? error : new PinnedError('network')
    } finally {
      clearTimeout(timer)
    }
  }
}

/**
 * One request to one address that was checked (RT-runtime.md 5.4): the name is looked up once, every answer must be allowed,
 * and the connection goes to one of them by number. A redirect is returned like any answer. An abort by the caller comes
 * back as the caller's own reason; everything else that goes wrong is a `PinnedError`.
 */
export async function pinnedRequest(
  rule: PinnedRule,
  req: PinnedRequest,
  signal: AbortSignal,
  deps: PinnedDeps = NODE_DEPS,
): Promise<PinnedResponse> {
  signal.throwIfAborted()
  const target = readOrigin(rule.origin)
  if (!target || (rule.allow === 'public' && INSIDE_NAME.test(target.name)))
    throw new PinnedError('address')
  if (!req.path.startsWith('/')) throw new PinnedError('other_origin')

  const watch = new Watch(signal, rule.totalMs)
  let connected = false
  try {
    const socket = await watch.within(rule.connectMs, open(rule, target, deps, watch.signal))
    connected = true
    const message = await watch.within(rule.firstByteMs, send(socket, target, req))
    message.on('error', () => {})
    const headers = readHead(message, rule.maxBytes)
    return { status: message.statusCode ?? 0, headers, body: bodyOf(message, rule, watch) }
  } catch (error) {
    watch.end(error)
    if (signal.aborted && !(error instanceof PinnedError)) throw error
    const said = error instanceof PinnedError ? error : new PinnedError('network')
    said.sent = connected
    throw said
  }
}

function bodyOf(
  message: IncomingMessage,
  rule: PinnedRule,
  watch: Watch,
): ReadableStream<Uint8Array> {
  const pieces = message[Symbol.asyncIterator]() as AsyncIterator<Buffer, undefined>
  let size = 0
  return new ReadableStream<Uint8Array>(
    {
      async pull(controller) {
        try {
          const next = await watch.within(rule.idleMs, pieces.next())
          if (next.done) {
            watch.end()
            return controller.close()
          }
          size += next.value.byteLength
          if (size > rule.maxBytes) throw new PinnedError('too_large')
          controller.enqueue(next.value)
        } catch (error) {
          watch.end(error)
          throw error
        }
      },
      cancel(reason) {
        watch.end(reason)
      },
    },
    // Nothing is read ahead: a slow reader must not look like a silent server.
    { highWaterMark: 0 },
  )
}
