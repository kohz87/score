import dns from 'node:dns'
import { syncBuiltinESMExports } from 'node:module'
import net from 'node:net'
import { networkInterfaces } from 'node:os'

// Below `fetch`: no name is looked up and no socket leaves this machine (`node:tls` and `node:http` connect through
// `net.Socket`). A socket file and the machine's own addresses stay open for servers that a test started itself.
const own = new Set(['localhost', '::', '0.0.0.0', '::1'])
for (const list of Object.values(networkInterfaces()))
  for (const { address } of list ?? []) own.add(address)
const isOwn = (host: unknown) =>
  host === undefined || (typeof host === 'string' && (own.has(host) || /^127\.[\d.]+$/.test(host)))

function refuse(what: string): never {
  throw new Error(`A test ${what} outside this machine: hand in a fake one`)
}

const GUARDED = Symbol.for('score.test.noSockets')
type Any = (...args: unknown[]) => unknown

/** Node hands its own calls over as one array of options and callback. */
function hostOf(args: unknown[]): unknown {
  const [first, second] = Array.isArray(args[0]) ? (args[0] as unknown[]) : args
  if (typeof first === 'object' && first !== null)
    return 'path' in first && first.path ? undefined : (first as { host?: unknown }).host
  return typeof second === 'string' ? second : undefined
}

export function closeSockets(): void {
  const done = globalThis as { [GUARDED]?: true }
  if (done[GUARDED]) return
  done[GUARDED] = true

  const socket = net.Socket.prototype as unknown as { connect: Any }
  const connect = socket.connect
  socket.connect = function (this: unknown, ...args: unknown[]) {
    if (!isOwn(hostOf(args) ?? undefined)) refuse('opened a connection')
    return connect.apply(this, args)
  }
  for (const [holder, name] of [
    [dns, 'lookup'],
    [dns.promises, 'lookup'],
  ] as const) {
    const lookup = holder[name] as Any
    ;(holder as unknown as Record<string, Any>)[name] = (...args) =>
      isOwn(args[0]) ? lookup(...args) : refuse('looked up a name')
  }
  for (const holder of [dns, dns.promises] as unknown as Record<string, unknown>[])
    for (const name of Object.keys(holder))
      if (/^(?:resolve|reverse$|lookupService$)/.test(name) && typeof holder[name] === 'function')
        holder[name] = () => refuse('looked up a name')
  syncBuiltinESMExports()
}
