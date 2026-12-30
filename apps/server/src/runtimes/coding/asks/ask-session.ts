import { z } from 'zod'

// The questions of one connection (RT.CC-11): how many, in which order, and that each gets one answer at most.

/** One question, the file it would write included. The bridge refuses more before it sends it. */
export const MAX_FRAME_BYTES = 1024 * 1024
export const MAX_OPEN_QUESTIONS = 16
/** Of those that a person may have to answer: what Score allows by itself in the box doesn't count. */
export const MAX_QUESTIONS = 200

export const HelloSchema = z.strictObject({ t: z.literal('hello'), token: z.string().max(200) })
const FrameSchema = z.discriminatedUnion('t', [
  z.strictObject({
    t: z.literal('ask'),
    n: z.int().positive(),
    tool: z.string().min(1).max(200),
    use: z.string().min(1).max(200),
    input: z.unknown(),
  }),
  z.strictObject({ t: z.literal('gone'), n: z.int().positive() }),
])

/** What the program gets back: `message` is what its model reads. */
export type AskAnswer =
  /** `input`: what the tool gets instead of what it was asked with (a command of the box). */
  { behavior: 'allow'; input?: Record<string, unknown> } | { behavior: 'deny'; message: string }
export interface AskedQuestion {
  tool: string
  toolUseId: string
  input: unknown
  /** Why the program asks, when it says so (only over its host protocol). */
  why?: AskReason
  /** It would run outside the box of its turn (decision 266). */
  leaves?: true
  /** One of the program's own agents asks; absent: the turn itself does, or that isn't said. */
  from?: Sender
}
export interface Sender {
  id: string
  /** As the program calls it: words of a model. */
  name: string
  /** Where it works: the folder of the turn, or a copy. */
  folder: string
  /** The folder is a copy of the project. */
  own: boolean
}
/** `other`: an ordinary question. `hook`: a check of the project says "ask"; `rule`: one of its rules does. */
export interface AskReason {
  kind: string
  words: string | null
  /** The one check that asks; absent: there may be more. */
  alone?: boolean
  /** A check asks as well, whatever `kind` names. */
  hookAsked?: boolean
}
/** Called once for each question. `signal` ends with the connection, or when the program no longer waits. */
export type Asker = (question: AskedQuestion, signal: AbortSignal) => Promise<AskAnswer>

export const TOO_MANY = 'Too many questions, so this wasn’t allowed. Ask for one thing at a time.'
export const UNCHECKED = "Score couldn't check this call, so it didn't run it."

export function parsedFrame(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

export class AskSession {
  private readonly open = new Map<number, AbortController>()
  /** Numbers only go up, so none is used twice. */
  private last = 0
  private asked = 0

  constructor(
    private readonly send: (frame: object) => void,
    private readonly ask: Asker,
    private readonly onError: ((error: unknown) => void) | undefined,
  ) {}

  /** False: this isn't the bridge talking, so the line is cut. */
  heard(value: unknown): boolean {
    const { data: frame } = FrameSchema.safeParse(value)
    if (!frame) return false
    if (frame.t === 'gone') {
      this.open.get(frame.n)?.abort()
      this.open.delete(frame.n)
      return true
    }
    const { n, tool, use: toolUseId, input } = frame
    if (n <= this.last) return false
    this.last = n
    this.asked += 1
    if (this.open.size >= MAX_OPEN_QUESTIONS || this.asked > MAX_QUESTIONS) {
      this.send({ t: 'answer', n, behavior: 'deny', message: TOO_MANY })
      return true
    }
    const ended = new AbortController()
    this.open.set(n, ended)
    void this.ask({ tool, toolUseId, input }, ended.signal)
      .catch((error: unknown): AskAnswer => {
        this.onError?.(error)
        return { behavior: 'deny', message: UNCHECKED }
      })
      .then((answer) => {
        if (answer.behavior === 'allow' && answer.input !== undefined) this.asked -= 1
        // Taken back meanwhile: nobody waits for it.
        if (this.open.delete(n)) this.send({ t: 'answer', n, ...answer })
      })
      .catch((error: unknown) => this.onError?.(error))
    return true
  }

  end(): void {
    for (const ended of this.open.values()) ended.abort()
    this.open.clear()
  }
}
