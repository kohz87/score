import { duplexPair, type Duplex } from 'node:stream'
import { SIZE } from '../../../src/desks/box/switches.ts'
import { DESKTOP_LIMITS } from '../../../src/desks/desktop/types.ts'
import { encodePng } from '../../../src/desks/view/png.ts'

// The program that operates a desktop, made up: it answers on one end of a line as the real one does, or as it never should.

export type Answers =
  | 'good'
  /** Words, but it says that it didn't do it. */
  | 'refuses'
  /** An error of the protocol, not of the tool. */
  | 'error'
  /** Not JSON; the good answer follows. */
  | 'broken'
  /** JSON of another shape. */
  | 'shapeless'
  /** Longer than Score reads. */
  | 'huge'
  /** Short enough, but of countless tiny entries. */
  | 'countless'
  /** One in the other, without end. */
  | 'nested'
  /** After the time that Score waits. */
  | 'late'
  | 'missing'
  /** An answer that nobody asked for before its own, and a message that is none. */
  | 'noisy'
  /** The line ends in its place. */
  | 'ends'

export interface Asked {
  tool: string
  args: Record<string, unknown>
}
/** By the clock that tests can set, so a slow computer changes nothing. */
const wait = (ms: number) => new Promise<void>((resolve) => void setTimeout(resolve, ms))

/** Shorter than the real ones. */
export const LIMITS = { ...DESKTOP_LIMITS, messageBytes: 300_000, requestMs: 40 }
export const LATE_MS = 90

export const plainPng = encodePng(
  SIZE.width,
  SIZE.height,
  new Uint8Array(SIZE.width * SIZE.height * 4).fill(200),
)

export function madeUpDriver(
  plans: Answers[] = [],
  onAsked: (asked: Asked) => void = () => undefined,
) {
  const [score, driver] = duplexPair()
  const asked: Asked[] = []
  let lastId = 0
  /** Requests without an answer yet. More than one at a time is Score's mistake. */
  let open = 0
  let most = 0
  const state = {
    ...{ png: plainPng, windows: [] as unknown, typingMs: 0 },
    refusal: 'No window has the focus.',
  }
  const say = (id: unknown, rest: object) =>
    void driver.write(JSON.stringify({ jsonrpc: '2.0', id, ...rest }) + '\n')
  const result = (tool: string, id: number, refuses = false) => {
    const text = refuses ? state.refusal : `did ${tool} ${id}`
    const content: object[] = [{ type: 'text', text }]
    if (tool === 'get_desktop_state' && !refuses)
      content.push({ type: 'image', data: state.png.toString('base64'), mimeType: 'image/png' })
    const structuredContent = { secret: 'only the driver’s', windows: state.windows }
    say(id, { result: { content, isError: refuses, structuredContent } })
  }
  async function answer(line: string) {
    const { id, params } = JSON.parse(line) as {
      id: number
      params: { name: string; arguments: Record<string, unknown> }
    }
    const { name: tool, arguments: args } = params
    asked.push({ tool, args })
    lastId = id
    open += 1
    most = Math.max(most, open)
    onAsked({ tool, args })
    const plan = plans.shift() ?? 'good'
    if (tool === 'type_text' && state.typingMs) await wait(state.typingMs)
    if (plan === 'missing') return
    if (plan === 'late') await wait(LATE_MS)
    open -= 1
    if (plan === 'ends') driver.end()
    else if (plan === 'huge')
      say(id, { result: { content: [{ type: 'text', text: 'x'.repeat(LIMITS.messageBytes) }] } })
    else if (plan === 'countless' || plan === 'nested') {
      const [open, close] = plan === 'nested' ? ['[', ']'] : ['0,', '']
      const many = open.repeat(40_000) + (plan === 'nested' ? close.repeat(40_000) : '0')
      const good = '"result":{"content":[{"type":"text","text":"did it"}]'
      driver.write(`{"jsonrpc":"2.0","id":${id},${good},"structuredContent":[${many}]}}\n`)
    } else if (plan === 'error') say(id, { error: { code: -32000, message: state.refusal } })
    else if (plan === 'shapeless') say(id, { result: { content: 'words' } })
    else {
      if (plan === 'broken') driver.write('{"jsonrpc":"2.0","id":\n')
      if (plan === 'noisy') {
        result(tool, id + 1000)
        driver.write('{"jsonrpc":"2.0","method":"notifications/message","params":{}}\n')
      }
      result(tool, id, plan === 'refuses')
    }
  }
  let text = ''
  driver.setEncoding('utf8')
  driver.on('data', (piece: string) => {
    const lines = (text + piece).split('\n')
    text = lines.pop()!
    for (const line of lines) void answer(line)
  })
  return {
    socket: score as Duplex,
    driver,
    idOf: () => lastId,
    asked,
    state,
    mostAtOnce: () => most,
    openNow: () => open,
  }
}
