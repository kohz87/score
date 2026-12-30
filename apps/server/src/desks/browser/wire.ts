import type { Duplex } from 'node:stream'
import { z } from 'zod'
import { EVENTS, METHODS } from './protocol.ts'
import type { EventName, EventParams, Method, Params, Reply } from './protocol.ts'

// The browser's control line: JSON messages, each ended by a zero byte. What comes in is written by a program that shows
// hostile pages, so nothing of it is trusted: sizes are limited, and every answer is checked before it is used.

const MB = 1024 * 1024
export const WIRE_LIMITS = {
  messageBytes: 32 * MB,
  /** Not yet taken by the browser. */
  unsentBytes: 64 * MB,
  requests: 200,
  requestMs: 15_000,
}
export type WireLimits = typeof WIRE_LIMITS

export type WireProblem = 'closed' | 'timeout' | 'refused' | 'unreadable' | 'too-large' | 'too-many'
export class WireError extends Error {
  constructor(
    readonly problem: WireProblem,
    message: string,
  ) {
    super(message)
  }
}

export interface Wire {
  send<M extends Method>(method: M, params: Params<M>, session?: string): Promise<Reply<M>>
  on<E extends EventName>(
    event: E,
    handler: (params: EventParams<E>, session: string | undefined) => void,
  ): void
  close(): void
  /** Resolves when the line has ended, whoever ended it. */
  closed: Promise<void>
}

/**
 * Cuts the stream at its zero bytes, or at another `mark`. Text is decoded only as a whole message, so no character is split. A message over the
 * limit is not kept: only its first bytes are given, to say whose answer it was.
 */
export class MessageCutter {
  private kept = Buffer.alloc(0)
  private length = 0
  private tooLong: Buffer | null = null
  constructor(
    private readonly limit: number,
    /** The bytes are only valid during the call. */
    private readonly take: (message: Buffer) => void,
    private readonly skip: (start: Buffer) => void,
    private readonly mark = 0,
  ) {}

  /** Bytes of memory held for a message that hasn't ended. */
  get held(): number {
    return this.kept.length
  }

  push(chunk: Buffer): void {
    let from = 0
    while (from < chunk.length) {
      const end = chunk.indexOf(this.mark, from)
      const part = chunk.subarray(from, end < 0 ? chunk.length : end)
      // A message that is whole in this chunk is read in place.
      if (end >= 0 && !this.length && !this.tooLong && part.length <= this.limit) {
        if (part.length) this.take(part)
      } else {
        this.keep(part)
        if (end < 0) return
        const { kept, length, tooLong } = this
        this.drop()
        if (tooLong) this.skip(tooLong)
        else if (length) this.take(kept.subarray(0, length))
      }
      from = end + 1
    }
  }

  drop(): void {
    this.kept = Buffer.alloc(0)
    this.length = 0
    this.tooLong = null
  }

  private keep(part: Buffer): void {
    if (this.tooLong) return
    const length = this.length + part.length
    if (length > this.limit) {
      const start = Buffer.concat([this.kept.subarray(0, this.length), part.subarray(0, 64)])
      this.drop()
      this.tooLong = Buffer.from(start.subarray(0, 64))
      return
    }
    if (length > this.kept.length) {
      // Doubled, so that many tiny pieces cost neither an object each nor a copy each.
      const wider = Buffer.allocUnsafe(
        Math.min(this.limit, Math.max(length, this.length * 2, 1024)),
      )
      this.kept.copy(wider, 0, 0, this.length)
      this.kept = wider
    }
    part.copy(this.kept, this.length)
    this.length = length
  }
}

const Incoming = z.object({
  id: z.number().int().optional(),
  method: z.string().optional(),
  params: z.unknown().optional(),
  result: z.unknown().optional(),
  error: z.object({ message: z.string().catch('') }).optional(),
  sessionId: z.string().optional(),
})

interface Open {
  method: Method
  session: string | undefined
  resolve: (reply: never) => void
  reject: (error: WireError) => void
  timer: NodeJS.Timeout
}

export function createWire(socket: Duplex, limits: WireLimits = WIRE_LIMITS): Wire {
  const open = new Map<number, Open>()
  const handlers = new Map<string, ((params: never, session: string | undefined) => void)[]>()
  let lastId = 0
  let ended = false
  let markClosed!: () => void
  const closed = new Promise<void>((resolve) => (markClosed = resolve))

  const settle = (id: number): Open | undefined => {
    const request = open.get(id)
    if (!request) return undefined
    open.delete(id)
    clearTimeout(request.timer)
    return request
  }

  const answer = (id: number, message: z.infer<typeof Incoming>) => {
    // An answer on another session than the question's isn't its answer.
    if (open.get(id)?.session !== message.sessionId && !message.error) return
    const request = settle(id)
    if (!request) return
    if (message.error) return request.reject(new WireError('refused', message.error.message))
    const reply = METHODS[request.method].reply.safeParse(message.result)
    if (reply.success) request.resolve(reply.data as never)
    else request.reject(new WireError('unreadable', `${request.method}: unreadable answer`))
  }

  const receive = (bytes: Buffer) => {
    let message: z.infer<typeof Incoming>
    try {
      const read = Incoming.safeParse(JSON.parse(bytes.toString('utf8')))
      if (!read.success) return
      message = read.data
    } catch {
      return
    }
    if (message.id !== undefined) return answer(message.id, message)
    const name = message.method
    if (name === undefined || !Object.hasOwn(EVENTS, name)) return
    const params = EVENTS[name as EventName].safeParse(message.params)
    if (!params.success) return
    for (const handler of handlers.get(name) ?? []) handler(params.data as never, message.sessionId)
  }

  const cutter = new MessageCutter(limits.messageBytes, receive, (start) => {
    const id = /^\{"id":(\d{1,15})[,}]/.exec(start.toString('latin1'))?.[1]
    if (id) settle(Number(id))?.reject(new WireError('too-large', 'The answer is too large.'))
  })

  const end = () => {
    if (ended) return
    ended = true
    cutter.drop()
    for (const id of [...open.keys()])
      settle(id)?.reject(new WireError('closed', 'The browser has closed.'))
    socket.destroy()
    markClosed()
  }

  socket.on('data', (chunk: Buffer) => {
    if (!ended) cutter.push(chunk)
  })
  socket.on('error', end)
  socket.on('end', end)
  socket.on('close', end)

  return {
    closed,
    close: end,
    on(event, handler) {
      const list = handlers.get(event) ?? []
      list.push(handler as never)
      handlers.set(event, list)
    },
    send(method, params, session) {
      if (ended) return Promise.reject(new WireError('closed', 'The browser has closed.'))
      if (open.size >= limits.requests || socket.writableLength > limits.unsentBytes)
        return Promise.reject(new WireError('too-many', 'The browser is too slow.'))
      const id = ++lastId
      return new Promise((resolve, reject) => {
        const timer = setTimeout(
          () => settle(id)?.reject(new WireError('timeout', 'The browser didn’t answer.')),
          limits.requestMs,
        )
        open.set(id, { method, session, resolve, reject, timer })
        socket.write(JSON.stringify({ id, method, params, sessionId: session }) + '\0')
      })
    },
  }
}
