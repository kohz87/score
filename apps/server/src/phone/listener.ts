import { constants } from 'node:crypto'
import type { Server as HttpServer } from 'node:http'
import { createServer, type AddressInfo, type Socket } from 'node:net'
import { createSecureContext, TLSSocket, type TLSSocketOptions } from 'node:tls'
import type { Gate, Ticket } from './gate.ts'
import { spkiOf } from './keys.ts'
import { Narrow, ONE_READ } from './narrow.ts'
import { placeOf, type Place } from './places.ts'

// A listener on the open internet (decision 232). What reaches HTTP has come through four doors: the gate, which counts connections;
// `Narrow`, which counts bytes; TLS 1.3 with a key on both sides, which node:tls does; and `admit`, which knows that key. Before that nothing a stranger sent is read by any code
// of Score, nothing is answered and nothing is logged: it is counted.

/** An `Error` of a socket is its peer's business. Without a listener it would end Score. */
const quiet = () => undefined
/** The only protocol, as TLS writes such a list: each name with its length before it. */
const HTTP_1 = Buffer.from('\x08http/1.1', 'latin1')

export interface Guest {
  id: string
  place: Place
}
export interface ListenerOptions {
  host: string
  port: number
  identity: { certificate: string; key: string }
  gate: Gate
  /** From the first byte to the end of the handshake. */
  handshakeMs: number
  /** Connections that got through: in all, and of one guest. */
  most: number
  mostEach: number
  /** Whose key it is, given its hash and its bytes. Null: nobody's, and the connection ends. */
  admit(this: void, spki: Buffer, place: Place): string | null
  /** Gets only connections with a key that `admit` knows. */
  http: HttpServer
  /** For the tests, where everybody comes from this computer. */
  placeOf?: typeof placeOf
  /** One that wasn't let in, for whatever reason. */
  onStranger?(this: void): void
}
export interface Listener {
  port: number
  /** Who is at the other end. Null: a socket that didn't come through here. */
  guestOf(this: void, socket: unknown): Guest | null
  has(this: void, id: string): boolean
  /** Ends every connection of this guest now. */
  drop(this: void, id: string): void
  close(this: void): Promise<void>
}

interface Connection {
  raw: Socket
  timer: NodeJS.Timeout
  guest: Guest | null
}

export async function listen(options: ListenerOptions): Promise<Listener> {
  const { gate, http, identity, admit, onStranger } = options
  const open = new Set<Connection>()
  const guests = new WeakMap<object, Guest>()

  const secureContext = createSecureContext({
    ...{ cert: identity.certificate, key: identity.key },
    ...{ minVersion: 'TLSv1.3', maxVersion: 'TLSv1.3' },
    ...{ sigalgs: 'ecdsa_secp256r1_sha256', ecdhCurve: 'X25519:P-256' },
    // No connection goes on from an earlier one: each brings its key again.
    secureOptions: constants.SSL_OP_NO_TICKET | constants.SSL_OP_NO_RENEGOTIATION,
    sessionIdContext: 'phone',
  })
  const tlsOptions: TLSSocketOptions = {
    ...{ isServer: true, secureContext, ALPNProtocols: HTTP_1 },
    // The key is what counts, and `letIn` compares it. No authority has a say in it, so none is asked.
    ...{ requestCert: true, rejectUnauthorized: false },
  }
  /** Before this returns, nobody has read what came after the handshake. */
  function letIn(
    connection: Connection,
    ticket: Ticket,
    place: Place,
    socket: TLSSocket,
    narrow: Narrow,
  ): void {
    const certificate = socket.getPeerX509Certificate()
    // One that signs itself: a phone has no others to show.
    const spki = certificate && !certificate.issuerCertificate && spkiOf(certificate.publicKey)
    const id = spki ? admit(spki, place) : null
    if (id === null) return void connection.raw.destroy()
    clearTimeout(connection.timer)
    const mine = [...open].filter(({ guest }) => guest?.id === id)
    // A phone that changed its network leaves connections behind that nobody ends: the oldest goes.
    if (mine.length >= options.mostEach) mine[0]!.raw.destroy()
    connection.guest = { id, place }
    gate.known(ticket, id)
    gate.done(ticket)
    guests.set(socket, connection.guest)
    narrow.widen()
    http.emit('connection', socket)
  }

  const server = createServer({
    ...{ noDelay: true, keepAlive: true, keepAliveInitialDelay: 60_000 },
    ...ONE_READ,
  })
  server.on('connection', (raw) => {
    raw.on('error', quiet)
    const address = raw.remoteAddress
    const ticket =
      address === undefined || open.size >= options.most
        ? null
        : gate.admit(address, () => raw.destroy())
    if (address === undefined || ticket === null) {
      raw.destroy()
      onStranger?.()
      return
    }
    const connection: Connection = {
      ...{ raw, guest: null },
      timer: setTimeout(() => raw.destroy(), options.handshakeMs),
    }
    open.add(connection)
    raw.once('close', () => {
      clearTimeout(connection.timer)
      open.delete(connection)
      if (connection.guest) return
      gate.done(ticket)
      onStranger?.()
    })
    const narrow = new Narrow(raw)
    const socket = new TLSSocket(narrow, tlsOptions)
    socket.on('error', quiet)
    socket.once('secure', () => {
      try {
        letIn(connection, ticket, (options.placeOf ?? placeOf)(address), socket, narrow)
      } catch {
        raw.destroy()
      }
    })
  })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen({ host: options.host, port: options.port }, () => {
      server.off('error', reject)
      // After this one an error is of one connection that couldn't be taken (no more files may be opened): the next may go.
      server.on('error', quiet)
      resolve()
    })
  })
  // It is handed connections and never listens itself; this is where Node begins to watch their times.
  http.emit('listening')
  return {
    port: (server.address() as AddressInfo).port,
    guestOf: (socket) => (typeof socket === 'object' && socket ? guests.get(socket) : null) ?? null,
    has: (id) => [...open].some(({ guest }) => guest?.id === id),
    drop(id) {
      for (const { raw, guest } of open) if (guest?.id === id) raw.destroy()
    },
    async close() {
      const closed = new Promise<void>((resolve) => server.close(() => resolve()))
      for (const { raw } of open) raw.destroy()
      // It never listened, so this only ends its watch over times. `emit` above begins that again.
      http.close()
      await closed
    },
  }
}
