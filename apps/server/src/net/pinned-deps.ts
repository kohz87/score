import { lookup } from 'node:dns/promises'
import { connect as connectTcp } from 'node:net'
import { networkInterfaces } from 'node:os'
import type { Duplex } from 'node:stream'
import { connect as connectTls } from 'node:tls'
import type { OwnAddress } from './address.ts'
import { PinnedError } from './pinned-error.ts'

// How the pinned client reaches the network. It decides nothing: which address is allowed is judged in `pinned-client.ts`.

export type PinnedSocket = Duplex & { readonly remoteAddress?: string | undefined }

/** All addresses of a name, asked for once. */
export type LookupAll = (name: string) => Promise<readonly { address: string }[]>
/** A plain connection to an address by number, with nothing sent yet. */
export type ConnectTo = (
  to: { address: string; port: number },
  signal: AbortSignal,
) => Promise<PinnedSocket>
/** TLS on a connection that is open. A certificate that isn't valid for `name` is a `PinnedError` with the code `tls`. */
export type SecureOn = (socket: Duplex, name: string, signal: AbortSignal) => Promise<Duplex>

export interface PinnedDeps {
  /** The addresses this computer has at this moment. */
  ownAddresses: () => readonly OwnAddress[]
  lookup: LookupAll
  connect: ConnectTo
  secure: SecureOn
}

const closed = () => new Error('Closed')

export const NODE_DEPS: PinnedDeps = {
  ownAddresses: () =>
    Object.values(networkInterfaces())
      .flatMap((all) => all ?? [])
      // Without a readable size, only the address itself is known.
      .map(({ address, cidr, family }) => ({
        address,
        prefix: cidr ? Number(cidr.split('/')[1]) : family === 'IPv4' ? 32 : 128,
      })),
  lookup: (name) => lookup(name, { all: true, order: 'verbatim' }),
  connect: ({ address, port }, signal) =>
    new Promise((resolve, reject) => {
      const socket = connectTcp({ host: address, port })
      signal.addEventListener('abort', () => socket.destroy(), { once: true })
      socket.on('error', reject)
      socket.on('close', () => reject(closed()))
      socket.on('connect', () => resolve(socket))
    }),
  secure: (socket, name, signal) =>
    new Promise((resolve, reject) => {
      // `host` is what the certificate is checked against. The option outweighs NODE_TLS_REJECT_UNAUTHORIZED.
      const tls = connectTls({
        socket,
        host: name,
        ...(/^[\d.]+$|:/.test(name) ? {} : { servername: name }),
        rejectUnauthorized: true,
        ALPNProtocols: ['http/1.1'],
      })
      signal.addEventListener('abort', () => tls.destroy(), { once: true })
      tls.on('error', (error) => reject(tls.authorizationError ? new PinnedError('tls') : error))
      tls.on('close', () => reject(closed()))
      tls.on('secureConnect', () => resolve(tls))
    }),
}
