import { z } from 'zod'
import { SCREEN_SERVER, type ScreenAnswer, type ScreenTurn } from './types.ts'

// The tool server of one connection, in Score's own process: the bridge beside the program only passes whole messages on.
// It has the tools of its turn and no other word: no resource, no prompt, nothing that names an agent.

const MAX_OPEN = 8
const MAX_CALLS = 2000
/** Whatever is asked, calls too: a program that asks more is out of order, and the line is cut. */
const MAX_ASKED = 10_000
const TOO_MANY = 'Too many calls at once. Wait for the answers first.'
const SCREEN = {
  name: SCREEN_SERVER,
  enough: 'This turn has used the screen too often. End it, or go on without the screen.',
}
const ODD = 'Score couldn’t read this call. Look at what the tool takes.'
/** Which limit a call went over, by name: an agent that only hears that it was wrong asks in many small steps instead (DT-29). */
function overLimit({ issues }: z.ZodError): string | null {
  for (const issue of issues) {
    const name = issue.path.join('.')
    if (name === '' || (issue.code !== 'too_big' && issue.code !== 'too_small')) continue
    const [most, limit] = issue.code === 'too_big' ? ['most', issue.maximum] : ['least', issue.minimum] // prettier-ignore
    const unit = issue.origin === 'string' ? (limit === 1 ? ' character' : ' characters') : ''
    return `This wasn’t done: “${name}” can be at ${most} ${limit}${unit}.`
  }
  return null
}
const FAILED = 'Something went wrong in Score, so this wasn’t done. Its log says more.'

const FrameSchema = z.strictObject({
  t: z.literal('m'),
  m: z.looseObject({
    id: z.union([z.string().max(200), z.number()]).nullish(),
    method: z.string().max(100).optional(),
    params: z.unknown().optional(),
  }),
})
const CallSchema = z.looseObject({ name: z.string(), arguments: z.unknown().optional() })
const VersionSchema = z.looseObject({ protocolVersion: z.string().max(40) })
const CancelledSchema = z.looseObject({ requestId: z.union([z.string(), z.number()]) })

/** Only `content`: Codex shows its model no picture that comes beside `structuredContent` (decision 262). */
const contentOf = ({ text, png, jpeg, failed }: ScreenAnswer) => ({
  content: [
    { type: 'text', text },
    ...(png ? [{ type: 'image', data: png.toString('base64'), mimeType: 'image/png' }] : []),
    ...(jpeg ? [{ type: 'image', data: jpeg.toString('base64'), mimeType: 'image/jpeg' }] : []),
  ],
  ...(failed ? { isError: true } : {}),
})

export class McpSession {
  private readonly open = new Map<string | number, AbortController>()
  private calls = 0
  private asked = 0

  constructor(
    private readonly send: (frame: object) => void,
    private readonly turn: Pick<ScreenTurn, 'tools' | 'call'>,
    private readonly onError: ((error: unknown) => void) | undefined,
    /** What the server is called, and what is said after too many calls. */
    private readonly about: { name: string; enough: string } = SCREEN,
  ) {}

  /** False: this isn't the bridge talking, so the line is cut. */
  heard(value: unknown): boolean {
    const { data } = FrameSchema.safeParse(value)
    if (!data) return false
    const { id, method, params } = data.m
    if (id === undefined || id === null) {
      const gone = method === 'notifications/cancelled' && CancelledSchema.safeParse(params).data
      if (gone) this.open.get(gone.requestId)?.abort()
      return true
    }
    if (method === undefined) return true
    if (++this.asked > MAX_ASKED) return false
    if (method === 'initialize')
      this.answer(id, {
        protocolVersion: VersionSchema.safeParse(params).data?.protocolVersion ?? '2025-11-25',
        capabilities: { tools: {} },
        serverInfo: { name: this.about.name, version: '1' },
      })
    else if (method === 'tools/list')
      this.answer(id, {
        tools: this.turn.tools.map(({ name, description, input }) => {
          const inputSchema = z.toJSONSchema(input, { io: 'input' })
          delete inputSchema.$schema
          return { name, description, inputSchema }
        }),
      })
    else if (method === 'tools/call') void this.call(id, params)
    // `server/discover` comes before `initialize`; an empty result sends the program on to that.
    else if (method === 'server/discover' || method === 'ping') this.answer(id, {})
    else this.say({ id, error: { code: -32601, message: 'Unknown method' } })
    return true
  }

  end(): void {
    for (const ended of this.open.values()) ended.abort()
    this.open.clear()
  }

  private async call(id: string | number, params: unknown): Promise<void> {
    const refuse = (text: string) => this.answer(id, contentOf({ text, failed: true }))
    const { data } = CallSchema.safeParse(params)
    const tool = data && this.turn.tools.find(({ name }) => name === data.name)
    if (!tool || this.open.has(id)) return refuse(ODD)
    if (this.open.size >= MAX_OPEN) return refuse(TOO_MANY)
    if (++this.calls > MAX_CALLS) return refuse(this.about.enough)
    const input = tool.input.safeParse(data.arguments ?? {})
    if (!input.success) return refuse(overLimit(input.error) ?? ODD)
    const ended = new AbortController()
    this.open.set(id, ended)
    try {
      const answer = await this.turn.call(tool.name, input.data, ended.signal)
      if (!ended.signal.aborted) this.answer(id, contentOf(answer))
    } catch (error) {
      if (ended.signal.aborted) return
      this.onError?.(error)
      refuse(FAILED)
    } finally {
      this.open.delete(id)
    }
  }

  private answer(id: string | number, result: object): void {
    this.say({ id, result })
  }
  private say(message: object): void {
    this.send({ t: 'm', m: { jsonrpc: '2.0', ...message } })
  }
}
