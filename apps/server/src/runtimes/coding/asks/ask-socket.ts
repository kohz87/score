import { randomBytes } from 'node:crypto'
import { chmodSync, mkdtempSync, rmSync } from 'node:fs'
import net from 'node:net'
import { join } from 'node:path'
import { AskSession, HelloSchema, MAX_FRAME_BYTES, parsedFrame, type Asker } from './ask-session.ts'

// The private line on which a launched program asks (RT.CC-11). A token is good for one connection of one launch, and all
// that connection can do is ask and take a question back: there is no word in it that answers, lists or changes one. A
// screen of the agent goes over the same line with a token of its own (decision 249), and neither can do what the other does.

const HELLO_MS = 5_000
const MAX_HELLO_BYTES = 1024
/** Connections that haven't said who they are. */
const MAX_STRANGERS = 16

/** Answers that lie here because nobody reads them. The bridge passes each on at once. */
const MAX_UNREAD = 256
/** The same in bytes: eight pictures of a screen at once fit. */
const MAX_UNREAD_BYTES = 32 * 1024 * 1024

/** What is said on one connection, once it is known whose it is. */
export interface LineSession {
  /** False: this isn't what was expected there, so the line is cut. */
  heard(frame: unknown): boolean
  end(): void
}
type Expected = (send: (frame: object) => void) => LineSession

export class AskSocket {
  private server: net.Server | null = null
  private dir: string | null = null
  private starting: Promise<string> | null = null
  private readonly tokens = new Map<string, Expected>()
  private readonly sockets = new Set<net.Socket>()
  private strangers = 0
  private closed = false

  constructor(
    private readonly options: {
      /** Where the socket's own folder is made: the user's runtime folder, or the temporary one. */
      runtimeDir: string
      onError?: ((error: unknown) => void) | undefined
      helloMs?: number | undefined
    },
  ) {}

  /** The socket's path; it listens from the first time on. */
  async listen(): Promise<string> {
    this.starting ??= this.start()
    try {
      return await this.starting
    } catch (error) {
      this.starting = null
      throw error
    }
  }

  private async start(): Promise<string> {
    if (this.closed) throw new Error('The line for questions is closed')
    // Made by this process with a name nobody could know before, and only its user may look into it.
    this.dir = mkdtempSync(join(this.options.runtimeDir, 'score-ask-'))
    chmodSync(this.dir, 0o700)
    const path = join(this.dir, 'ask.sock')
    const server = net.createServer((socket) => this.accept(socket))
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      server.listen(path, () => {
        server.off('error', reject)
        resolve()
      })
    })
    server.on('error', (error) => this.options.onError?.(error))
    this.server = server
    if (this.closed) {
      this.shut()
      throw new Error('The line for questions is closed')
    }
    chmodSync(path, 0o600)
    return path
  }

  /** A token for one launch. */
  expect(ask: Asker): string {
    return this.expectSession((send) => new AskSession(send, ask, this.options.onError))
  }
  /** The same for something else than questions. */
  expectSession(make: Expected): string {
    const token = randomBytes(32).toString('base64url')
    this.tokens.set(token, make)
    return token
  }

  /** The launch is over: a token nobody used is good for nothing any more. */
  forget(token: string): void {
    this.tokens.delete(token)
  }

  close(): void {
    this.closed = true
    this.tokens.clear()
    this.shut()
  }

  private shut(): void {
    for (const socket of this.sockets) socket.destroy()
    this.server?.close()
    this.server = null
    if (this.dir) rmSync(this.dir, { recursive: true, force: true })
    this.dir = null
  }

  private accept(socket: net.Socket): void {
    if (this.strangers >= MAX_STRANGERS) return void socket.destroy()
    this.sockets.add(socket)
    this.strangers += 1
    let stranger = true
    const hello = setTimeout(() => socket.destroy(), this.options.helloMs ?? HELLO_MS)
    hello.unref()
    const known = () => {
      if (stranger) this.strangers -= 1
      stranger = false
      clearTimeout(hello)
    }
    let session: LineSession | null = null
    let unread = 0
    const say = (value: object) => {
      if (!socket.writable) return
      if (unread >= MAX_UNREAD || socket.writableLength > MAX_UNREAD_BYTES)
        return void socket.destroy()
      unread += 1
      socket.write(`${JSON.stringify(value)}\n`, () => (unread -= 1))
    }
    socket.on('error', () => socket.destroy())
    socket.on('close', () => {
      known()
      this.sockets.delete(socket)
      session?.end()
    })
    const line = (text: string): boolean => {
      const frame = parsedFrame(text)
      if (session) return session.heard(frame)
      const { data } = HelloSchema.safeParse(frame)
      const make = data && this.tokens.get(data.token)
      if (!make) return false
      // Used: whoever comes with it next is a stranger.
      this.tokens.delete(data.token)
      known()
      session = make(say)
      socket.write('{"t":"ok"}\n')
      return true
    }
    let pieces: Buffer[] = []
    let size = 0
    socket.on('data', (chunk) => {
      let rest = typeof chunk === 'string' ? Buffer.from(chunk) : chunk
      for (;;) {
        const end = rest.indexOf(10)
        const part = end < 0 ? rest : rest.subarray(0, end)
        size += part.length
        if (size > (session ? MAX_FRAME_BYTES : MAX_HELLO_BYTES)) return void socket.destroy()
        pieces.push(part)
        if (end < 0) return
        const text = Buffer.concat(pieces).toString('utf8')
        pieces = []
        size = 0
        if (!line(text)) return void socket.destroy()
        if (socket.destroyed) return
        rest = rest.subarray(end + 1)
      }
    })
  }
}
