import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Socket } from 'node:net'
import { parseAddress, unwrapped } from '../net/address.ts'

// Who may hold a connection of the network door (decision 280). A connection belongs to a stranger until a paired browser asks
// something on it, and again when that browser is removed, signs out or its time is over: then it ends. Strangers have few places and little time, and when the places are full their oldest one ends: so somebody who only
// holds connections keeps neither a paired browser out nor, for longer than a moment, a new one.

export interface StrangerLimits {
  /** Connections of strangers: from one address (several people can have the same one), and in all. */
  readonly each: number
  readonly all: number
  /** From the connection to the first whole request, handshake included, and between two requests. */
  readonly idleMs: number
  /** For the rest of a request whose head is there. What a stranger may send is a few hundred bytes. */
  readonly bodyMs: number
  /** For taking the answer: the app's files over a slow line. */
  readonly answerMs: number
}
/** A browser opens six connections to one address, so four new ones at a time have room behind one. */
export const STRANGER_LIMITS: StrangerLimits = {
  ...{ each: 24, all: 128 },
  ...{ idleMs: 15_000, bodyMs: 5_000, answerMs: 120_000 },
}

interface Connection {
  /** Where it came from, as strangers are counted. */
  place: string
  socket: Socket
  /** Of a paired browser: stops waiting for the end of its session. */
  paired: (() => void) | undefined
  timer: NodeJS.Timeout | undefined
  request: IncomingMessage | undefined
}
type End = Pick<Socket, 'remoteAddress' | 'remotePort'>
/**
 * Strangers are counted by address; in IPv6 by network, for every computer there has as many addresses as it likes. An IPv4 address
 * written as an IPv6 one is the same address.
 */
export function placeOf(address: string): string {
  const bytes = parseAddress(address.split('%', 1)[0]!)
  if (!bytes) return address
  const own = unwrapped(bytes)
  return own.length === 4 ? own.join('.') : Buffer.from(own.subarray(0, 8)).toString('hex')
}

/** A sign-out, or the removal of oneself: who asks for its own end still gets the answer. */
const asksForItsEnd = ({ method, url, complete }: IncomingMessage): boolean =>
  complete && method !== 'GET' && /^\/api\/session(?=[/?]|$)/.test(url ?? '')

/** TLS and HTTP see another socket than the listener, with the same other end. */
const keyOf = (socket: End) => `${socket.remoteAddress} ${socket.remotePort}`

export function watchStrangers(
  /** Calls `ended` when the session of this request ends, or gives back undefined when it has none. */
  watchSession: (request: IncomingMessage, ended: () => void) => (() => void) | undefined,
  limits: StrangerLimits = STRANGER_LIMITS,
) {
  /** The oldest first. */
  const open = new Map<string, Connection>()

  function within(one: Connection, ms: number): void {
    clearTimeout(one.timer)
    one.timer = setTimeout(() => one.socket.destroy(), ms)
    one.timer.unref()
  }
  function leave(key: string, one: Connection): void {
    clearTimeout(one.timer)
    one.paired?.()
    one.paired = undefined
    if (open.get(key) === one) open.delete(key)
  }
  function makeRoom(place: string): void {
    const strangers = [...open].filter(([, one]) => !one.paired)
    const same = strangers.filter(([, one]) => one.place === place)
    const oldest =
      same.length >= limits.each ? same[0] : strangers.length >= limits.all && strangers[0]
    if (!oldest) return
    leave(...oldest)
    oldest[1].socket.destroy()
  }

  return {
    /** A new connection, before a byte of it is read. */
    enter(socket: Socket): void {
      const address = socket.remoteAddress
      if (address === undefined) return void socket.destroy()
      const place = placeOf(address)
      makeRoom(place)
      const key = keyOf(socket)
      const one: Connection = {
        place,
        socket,
        paired: undefined,
        timer: undefined,
        request: undefined,
      }
      open.set(key, one)
      socket.once('close', () => leave(key, one))
      within(one, limits.idleMs)
    },
    /** The head of a request is there, and its door is known. */
    asks(request: IncomingMessage, response: ServerResponse): void {
      const one = open.get(keyOf(request.socket))
      if (!one) return
      one.request = request
      // Let go first: a session that is found to be over here gets its answer, and its other connections end.
      one.paired?.()
      one.paired = watchSession(request, () => {
        one.paired = undefined
        if (!asksForItsEnd(request) || response.writableFinished) return void one.socket.destroy()
        if (!response.headersSent) response.setHeader('connection', 'close')
        within(one, limits.bodyMs)
      })
      if (one.paired) return clearTimeout(one.timer)
      within(one, limits.bodyMs)
      const isWhole = () => {
        if (!request.complete || one.request !== request) return
        within(one, response.writableFinished ? limits.idleMs : limits.answerMs)
      }
      // One without a body is whole as soon as the parser comes back from this call.
      setImmediate(isWhole)
      request.once('end', isWhole)
      response.once('finish', isWhole)
    },
    count: (): number => open.size,
  }
}
