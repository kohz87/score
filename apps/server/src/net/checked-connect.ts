import { addressKind, isNeighbour, parseAddress, type OwnAddress } from './address.ts'
import type { PinnedDeps, PinnedSocket } from './pinned-client.ts'
import { PinnedError } from './pinned-error.ts'

/** A name with many addresses must not make Score knock on all of them. */
const MAX_TRIES = 4
const INSIDE_NAME = /(?:^|\.)(?:localhost|local|internal)$/
const NAME = /^[a-z\d_-]{1,63}(?:\.[a-z\d_-]{1,63})*$/

export type ConnectDeps = Pick<PinnedDeps, 'lookup' | 'connect'> & {
  /** What counts as this computer and its networks, asked for each connection and within its time. */
  ownAddresses: () => readonly OwnAddress[] | Promise<readonly OwnAddress[]>
}

/**
 * A host in its one spelling: small letters, no brackets, no dot at the end. Null for whatever two readers could take for two
 * hosts: numbers in odd forms, letters outside ASCII (a browser sends punycode), empty parts.
 */
export function canonicalHost(text: string): string | null {
  const inside = /^\[(.*)\]$/s.exec(text)?.[1]
  const address = parseAddress(inside ?? text)
  if (address && (address.length === 16 || inside === undefined))
    return (inside ?? text).toLowerCase()
  if (!/^[\x21-\x7e]{1,254}$/.test(text)) return null
  const name = text.toLowerCase().replace(/\.$/, '')
  // The parser turns `0x7f.1` and the like into an address, so what comes out is no longer what was written.
  return NAME.test(name) && !parseAddress(name) && URL.parse(`http://${name}`)?.hostname === name
    ? name
    : null
}

/** Every answer of the one lookup must be public and elsewhere; else the name as a whole is refused. */
async function checkedAddresses(name: string, deps: ConnectDeps) {
  const [texts, own] = await Promise.all([
    parseAddress(name) ? [name] : deps.lookup(name).then((all) => all.map((one) => one.address)),
    deps.ownAddresses(),
  ])
  return texts.map((text) => {
    const bytes = parseAddress(text)
    if (!bytes || addressKind(bytes) !== 'public' || isNeighbour(bytes, own))
      throw new PinnedError('address')
    return { text, bytes }
  })
}

async function open(name: string, port: number, deps: ConnectDeps, signal: AbortSignal) {
  const addresses = await checkedAddresses(name, deps)
  for (const { text, bytes } of addresses.slice(0, MAX_TRIES)) {
    signal.throwIfAborted()
    const socket = await deps.connect({ address: text, port }, signal).catch(() => null)
    if (!socket) continue
    // A late error must not be nobody's, and a socket that comes after the end is closed here.
    socket.on('error', () => {})
    signal.addEventListener('abort', () => socket.destroy(), { once: true })
    const remote = parseAddress(socket.remoteAddress ?? '')
    const same = remote !== null && Buffer.compare(remote, bytes) === 0
    if (signal.aborted || !same) socket.destroy()
    signal.throwIfAborted()
    if (!same) throw new PinnedError('address')
    return socket
  }
  throw new PinnedError('network')
}

/**
 * A connection to a public address: one lookup, every answer checked, connected by number, and compared again before anything
 * is sent. The socket is closed when `signal` ends. An abort comes back as the caller's own reason, all else as a `PinnedError`.
 */
export async function checkedConnect(
  target: { host: string; port: number },
  rule: { allow: 'public'; connectMs: number },
  signal: AbortSignal,
  deps: ConnectDeps,
): Promise<PinnedSocket> {
  signal.throwIfAborted()
  const name = canonicalHost(target.host)
  if (name === null || INSIDE_NAME.test(name)) throw new PinnedError('address')
  const late = new AbortController()
  const either = AbortSignal.any([signal, late.signal])
  const timer = setTimeout(() => late.abort(new PinnedError('timeout')), rule.connectMs)
  const ended = new Promise<never>((_, reject) => {
    either.addEventListener('abort', () => reject(either.reason as Error), { once: true })
  })
  ended.catch(() => {})
  try {
    return await Promise.race([ended, open(name, target.port, deps, either)])
  } catch (error) {
    if (either.aborted) throw either.reason
    throw error instanceof PinnedError ? error : new PinnedError('network')
  } finally {
    clearTimeout(timer)
  }
}
