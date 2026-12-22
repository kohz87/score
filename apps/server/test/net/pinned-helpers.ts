import { Duplex } from 'node:stream'
import type { OwnAddress } from '../../src/net/address.ts'
import type { PinnedDeps, PinnedRule } from '../../src/net/pinned-client.ts'

// A made-up network: names, and what answers behind an address. No socket is opened, not even to this computer.

export const PUBLIC = '93.184.215.14'
export const OTHER = '151.101.1.69'

export const RULE: PinnedRule = {
  allow: 'public',
  origin: 'https://pages.example',
  maxBytes: 5_000_000,
  connectMs: 10_000,
  firstByteMs: 30_000,
  idleMs: 30_000,
  totalMs: null,
}

/** Gets the head of the request; writes the answer. */
export type Answer = (request: string, socket: FakeSocket) => void

export class FakeSocket extends Duplex {
  sent = ''
  #answered = false
  readonly remoteAddress: string | undefined
  readonly #answer: Answer
  constructor(remoteAddress: string | undefined, answer: Answer) {
    super()
    this.remoteAddress = remoteAddress
    this.#answer = answer
  }
  override _read(): void {}
  override _write(chunk: Buffer, _encoding: string, done: () => void): void {
    this.sent += chunk.toString('latin1')
    done()
    if (this.#answered || !this.sent.includes('\r\n\r\n')) return
    this.#answered = true
    queueMicrotask(() => this.#answer(this.sent, this))
  }
  /** Bytes from the other side; null: it closes. */
  reply(...pieces: (string | Buffer | null)[]): void {
    for (const piece of pieces)
      if (!this.destroyed)
        this.push(typeof piece === 'string' ? Buffer.from(piece, 'latin1') : piece)
  }
}

export const page = (body: string, type = 'text/plain', status = '200 OK'): string =>
  `HTTP/1.1 ${status}\r\ncontent-type: ${type}\r\ncontent-length: ${Buffer.byteLength(body, 'latin1')}\r\n\r\n${body}`
export const redirect = (location: string, status = 302): string =>
  `HTTP/1.1 ${status} Moved\r\nlocation: ${location}\r\ncontent-length: 0\r\n\r\n`

export interface FakeNet {
  net: PinnedDeps
  lookups: string[]
  connects: { address: string; port: number }[]
  /** Names the TLS greeting was for. */
  greeted: string[]
  sockets: FakeSocket[]
}

export function fakeNet(
  parts: {
    /** Answers of each lookup, in turn; the last one stays. */
    names?: Record<string, string[][]>
    answer?: Answer | string
    own?: OwnAddress[]
    remote?: (address: string) => string | undefined
    connect?: PinnedDeps['connect']
    secure?: PinnedDeps['secure']
  } = {},
): FakeNet {
  const { names, answer = page('hello'), remote = (address: string) => address } = parts
  const lookups: string[] = []
  const fake: FakeNet = {
    lookups,
    connects: [],
    greeted: [],
    sockets: [],
    net: {
      ownAddresses: () => parts.own ?? [],
      lookup: async (name) => {
        const turns = names ? (names[name] ?? [[]]) : [[PUBLIC]]
        const turn = lookups.filter((one) => one === name).length
        lookups.push(name)
        return turns[Math.min(turn, turns.length - 1)]!.map((address) => ({ address }))
      },
      connect: async (to, signal) => {
        fake.connects.push(to)
        if (parts.connect) return parts.connect(to, signal)
        const say: Answer =
          typeof answer === 'string' ? (_, socket) => socket.reply(answer) : answer
        const socket = new FakeSocket(remote(to.address), say)
        fake.sockets.push(socket)
        return socket
      },
      secure: async (socket, name, signal) => {
        fake.greeted.push(name)
        return parts.secure ? parts.secure(socket, name, signal) : socket
      },
    },
  }
  return fake
}
