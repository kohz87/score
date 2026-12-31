import { createInnerClaudeParser } from '../claude-parser.ts'
import { eventBytes, withBounds } from '../note.ts'
import type { CodingEvent, LineParser, LongListener } from '../types.ts'
import { Compacted, HostRecord, Replay } from './records.ts'

type Result = Extract<CodingEvent, { kind: 'result' }>
type Usage = Extract<CodingEvent, { kind: 'usage' }>

const HALF_WAY = 'Claude Code ended in the middle of its work'
const SHORTENED = 'The conversation so far was shortened.'

/**
 * Claude Code with its input kept open (LW-2): one run has several turns of the program, each with a result. The run has one
 * answer all the same, known only once the program has ended: the last result if that is an error, else the last one with
 * words, as a turn that only takes note of something has none. Work after the last result means that it was cut off.
 */
export function createLongClaudeParser(
  cwd: string | undefined,
  listener: LongListener,
  memory?: () => boolean,
): LineParser {
  const inner = createInnerClaudeParser(cwd, memory)
  let last: Result | null = null
  let answer: Result | null = null
  let halfWay = false
  let compacted = false
  let finished = false
  const used = { input: 0, output: 0 }
  let ttftMs: number | undefined

  /** Each result counts its own turn; the cost and the counts by model are totals of the session already. */
  const summed = (event: Usage): Usage => {
    used.input += event.inputTokens
    used.output += event.outputTokens
    ttftMs ??= event.ttftMs
    return {
      ...{ ...event, inputTokens: used.input, outputTokens: used.output },
      ...(ttftMs === undefined ? {} : { ttftMs }),
    }
  }
  const hold = (event: Result): void => {
    const shortened = compacted && event.ok && !event.verdict?.eligible
    last = shortened
      ? { ...event, text: SHORTENED, verdict: { eligible: true, reply: SHORTENED, reason: null } }
      : event
    if (last.ok && last.verdict?.eligible && (!shortened || !answer)) answer = last
    halfWay = false
    compacted = false
    inner.nextTurn()
    listener.result()
  }
  const parse = (line: string): CodingEvent[] => {
    let value: unknown = null
    try {
      value = JSON.parse(line)
    } catch {
      // The inner parser counts it.
    }
    const type = (value as { type?: unknown } | null)?.type
    const replay = Replay.safeParse(value).success
    if (Compacted.safeParse(value).success) compacted = true
    if ((type === 'assistant' || type === 'user') && !replay) halfWay = true
    listener.record(value)
    if (HostRecord.safeParse(value).success) return []
    const events: CodingEvent[] = []
    for (const event of inner.parse(line))
      if (event.kind === 'result') hold(event)
      else events.push(event.kind === 'usage' ? summed(event) : event)
    return events
  }
  return withBounds({
    stats: inner.stats,
    quota: () => inner.quota?.() ?? null,
    notes: () => inner.notes?.() ?? { person: [], log: [] },
    lossReason: () => inner.lossReason?.() ?? (halfWay && last ? HALF_WAY : null),
    parse,
    finish: () => {
      if (finished) return []
      finished = true
      const one = last?.ok ? (answer ?? last) : last
      return one ? [one] : []
    },
    ownBytes: () => eventBytes(last) + (answer === last ? 0 : eventBytes(answer)),
  })
}
