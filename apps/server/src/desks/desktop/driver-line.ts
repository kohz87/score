import { randomInt } from 'node:crypto'
import type { Duplex } from 'node:stream'
import { z } from 'zod'
import type { DriverTool } from '../box/switches.ts'
import { MessageCutter } from '../browser/wire.ts'
import { tooMany } from './json-size.ts'
import { DESKTOP_LIMITS, DesktopError } from './types.ts'

// Score's end of the line to the program that operates a desktop: MCP, one message a line, over `control.sock`. The box has said
// hello to it already (`desk.mjs`). It does one thing at a time and can't be stopped at it, so Score asks one thing at a time, and
// asks nothing new while an answer is owed: else an action could still run when a person drives.

export type LineLimits = Pick<
  typeof DESKTOP_LIMITS,
  | 'messageBytes'
  | 'wordsBytes'
  | 'entries'
  | 'depth'
  | 'junkMessages'
  | 'junkBytes'
  | 'requestMs'
  | 'launchMs'
>

export interface DriverAnswer {
  text: string
  /** The first picture, as it came. */
  png: Buffer | null
  /** Unchecked. */
  data: unknown
}

export interface DriverLine {
  /** Throws `DesktopError`. The signal ends the wait for its turn; what is asked already is waited for. */
  call(tool: DriverTool, args: object, signal: AbortSignal): Promise<DriverAnswer>
  /** Resolves when nothing is owed: the program does nothing of Score's any more. */
  settled(): Promise<void>
  close(): void
}

const GONE = 'The desktop isn’t running any more.'
/** Whoever operates it does one thing at a time, so after this it would do nothing more for anybody. */
const LATE =
  'The desktop didn’t answer in time, so Score turned it off. What was open on it is lost.'
const BROKE = 'The desktop ended by itself, or the program that operates it did.'
const JUNK = 'The program that operates the desktop sent too much that nobody asked for.'
const UNREADABLE = 'The desktop gave an answer that can’t be read. Look again before you go on.'
const TOO_LARGE = 'The desktop’s answer is too large.'
const STOPPED = 'This was stopped before it began.'
const NOT_DONE = 'The desktop couldn’t do this.'
const NOT_TAKEN = 'The program that operates the desktop refused this.'

const Message = z.object({
  jsonrpc: z.literal('2.0'),
  id: z.number().int(),
  result: z.unknown().optional(),
  error: z.object({ message: z.string().catch('') }).optional(),
})
const Result = z.object({
  content: z
    .array(
      z.discriminatedUnion('type', [
        z.object({ type: z.literal('text'), text: z.string() }),
        z.object({ type: z.literal('image'), data: z.string(), mimeType: z.literal('image/png') }),
      ]),
    )
    .max(10),
  isError: z.boolean().optional(),
  structuredContent: z.unknown().optional(),
})

/** Words of a program: on one line, without signs that steer a terminal, and short. */
export function plainWords(text: string, most: number): string {
  // The rest of a very long one would only cost time.
  const words = text
    .slice(0, most * 10)
    .toWellFormed()
    .replace(/\p{Cc}+/gu, ' ')
    .trim()
  return words.length > most ? `${words.slice(0, most - 1).toWellFormed()}…` : words
}

function read(message: z.infer<typeof Message>): DriverAnswer {
  const refused = (words: string, said: string) =>
    new DesktopError('refused', words, plainWords(said, DESKTOP_LIMITS.wordsLetters) || null)
  if (message.error) throw refused(NOT_TAKEN, message.error.message)
  const result = Result.safeParse(message.result)
  if (!result.success) throw new DesktopError('unreadable', UNREADABLE)
  const { content, isError, structuredContent } = result.data
  const text = content.flatMap((part) => (part.type === 'text' ? [part.text] : [])).join('\n')
  if (isError) throw refused(NOT_DONE, text)
  const image = content.find((part) => part.type === 'image')
  return { text, png: image ? Buffer.from(image.data, 'base64') : null, data: structuredContent }
}

/** What was asked and isn't answered. */
interface Owed {
  id: number
  /** The most bytes that its answer may have. */
  most: number
  /** Null once nobody waits for it any more. */
  settle: ((answer: () => DriverAnswer) => void) | null
}

/** `onEnd`: told once when the line has ended, whoever ended it, and why, as a sentence. */
export function createDriverLine(
  socket: Duplex,
  limits: LineLimits = DESKTOP_LIMITS,
  onEnd: (why: string) => void = () => undefined,
): DriverLine {
  let owed: Owed | null = null
  let ended = false
  /** Those that wait for their turn, in order. */
  const queue: (() => void)[] = []
  /** Those that wait until nothing is owed. */
  const quiet: (() => void)[] = []
  // Another start for each line: an answer owed to the line before can't be taken for one of this.
  let id = randomInt(2 ** 40)

  const next = () => {
    if (owed === null) queue.shift()?.()
  }
  /** Since the last answer. */
  const junk = { messages: 0, bytes: 0 }
  const over = (answer: () => DriverAnswer) => {
    const settle = owed?.settle
    owed = null
    Object.assign(junk, { messages: 0, bytes: 0 })
    settle?.(answer)
    for (const tell of quiet.splice(0)) tell()
    next()
  }
  const problem = (error: DesktopError) => () => {
    throw error
  }

  const tooLarge = (start: Buffer) => {
    const whose = /^\{"jsonrpc":"2\.0","id":(\d{1,15}),/.exec(
      start.subarray(0, 64).toString('latin1'),
    )?.[1]
    if (whose !== undefined && Number(whose) === owed?.id)
      over(problem(new DesktopError('too-large', TOO_LARGE)))
  }
  const cutter = new MessageCutter(
    limits.messageBytes,
    (bytes) => {
      junk.messages += 1
      if (junk.messages > limits.junkMessages) return
      if (bytes.length > (owed?.most ?? limits.wordsBytes) || tooMany(bytes, limits))
        return tooLarge(bytes)
      let message: z.infer<typeof Message>
      try {
        const known = Message.safeParse(JSON.parse(bytes.toString('utf8')))
        if (!known.success) return
        message = known.data
      } catch {
        return
      }
      if (message.id === owed?.id) over(() => read(message))
    },
    (start) => {
      junk.messages += 1
      tooLarge(start)
    },
    '\n'.charCodeAt(0),
  )

  const end = (why: string) => {
    if (ended) return
    ended = true
    cutter.drop()
    over(problem(new DesktopError('gone', GONE)))
    for (const go of queue.splice(0)) go()
    socket.destroy()
    onEnd(why)
  }
  socket.on('data', (chunk: Buffer) => {
    if (ended) return
    junk.bytes += chunk.length
    cutter.push(chunk)
    if (junk.messages > limits.junkMessages || junk.bytes > limits.junkBytes) end(JUNK)
  })
  for (const event of ['error', 'end', 'close']) socket.on(event, () => end(BROKE))

  /** Until nothing is owed. */
  function turn(signal: AbortSignal): Promise<void> {
    return new Promise((resolve, reject) => {
      const stop = () => {
        off()
        queue.splice(queue.indexOf(go), 1)
        reject(new DesktopError('stopped', STOPPED))
      }
      const off = () => signal.removeEventListener('abort', stop)
      const go = () => {
        off()
        resolve()
      }
      queue.push(go)
      signal.addEventListener('abort', stop, { once: true })
    })
  }

  return {
    close: () => end(BROKE),
    settled: () =>
      new Promise((resolve) => {
        if (owed === null) resolve()
        else quiet.push(resolve)
      }),
    async call(tool, args, signal) {
      while (!ended && !signal.aborted && owed !== null) await turn(signal)
      if (ended) throw new DesktopError('gone', GONE)
      if (signal.aborted) {
        // It may just have been given its turn.
        next()
        throw new DesktopError('stopped', STOPPED)
      }
      return new Promise((resolve, reject) => {
        id += 1
        const most = tool === 'get_desktop_state' ? limits.messageBytes : limits.wordsBytes
        const mine: Owed = { id, most, settle }
        const timer = setTimeout(
          () => {
            mine.settle = null
            reject(new DesktopError('late', LATE))
            end(LATE)
          },
          tool === 'launch_app' ? limits.launchMs : limits.requestMs,
        )
        function settle(answer: () => DriverAnswer) {
          clearTimeout(timer)
          try {
            resolve(answer())
          } catch (error) {
            reject(error as Error)
          }
        }
        owed = mine
        const params = { name: tool, arguments: args }
        socket.write(JSON.stringify({ jsonrpc: '2.0', id, method: 'tools/call', params }) + '\n')
      })
    },
  }
}
