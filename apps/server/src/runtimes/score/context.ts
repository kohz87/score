import { pairTools, type Message, type ToolEntry } from './tool-pairs.ts'
import { LIMITS, type ModelTarget } from './types.ts'

/** The part of a model's window that system, history and input may fill together. */
const WINDOW_SHARE = 0.8
/** The steps of the current turn whose results always stay whole: what the model is working with right now. */
const WHOLE_STEPS = 2

/**
 * RT-runtime.md 8.2 starts from the tokens the provider last reported and adds newer bytes. R2 counts bytes only, which
 * needs no stored count.
 */
export function estimateTokens(bytes: number): number {
  return Math.ceil(bytes / 3)
}

/** The most text of earlier turns that `fitHistory` can keep for any of these models. Null: a window isn't known. */
export function historyBytes(targets: readonly Pick<ModelTarget, 'windowTokens'>[]): number | null {
  let most = 0
  for (const { windowTokens } of targets) {
    if (windowTokens === null) return null
    most = Math.max(most, Math.floor(windowTokens * WINDOW_SHARE) * 3)
  }
  return most
}

/** How long a reply to ask for: a small model refuses a request that asks for more than its window can hold. */
export function outputLimit(windowTokens: number | null): number {
  if (windowTokens === null) return LIMITS.maxOutputTokens
  const quarter = Math.floor(windowTokens / 4)
  return Math.max(LIMITS.minOutputTokens, Math.min(LIMITS.maxOutputTokens, quarter))
}

/**
 * The messages of one request. Too much for the window: first the oldest whole turns are left out, then the results of the
 * current turn's older steps. A call never loses its result, and the input is always there.
 */
export function fitHistory(input: {
  system: string
  /** The size of the tool specs that go with the request (`toolSpecs().bytes`). Left out: there are none. */
  toolBytes?: number
  history: readonly ToolEntry[]
  input: string
  /** What the current turn did so far, oldest first. */
  steps?: readonly ToolEntry[]
  windowTokens: number | null
  /** Not part of the 80% rule: the other 20% of the window is what is left for the answer. */
  maxOutputTokens: number
  /** `half`: the vendor said that the last request was too long. */
  drop: 'none' | 'half'
}): { messages: Message[]; leftOutTurns: number; tooBig: boolean } {
  const { history, windowTokens } = input
  const current: ToolEntry[] = [
    { seq: 0, turnId: '', role: 'user', text: input.input },
    ...(input.steps ?? []),
  ]
  const turns = turnsOf(history)
  const systemBytes = Buffer.byteLength(input.system) + (input.toolBytes ?? 0)
  let currentBytes = sizeOf(pairTools(current))
  const most = windowTokens === null ? Infinity : windowTokens * WINDOW_SHARE
  let start = fromUser(turns, 0)
  let bytes = systemBytes + currentBytes
  for (const turn of turns.slice(start)) bytes += turn.bytes
  while (start < turns.length && estimateTokens(bytes) > most) {
    bytes -= turns[start]!.bytes
    start += 1
  }
  start = fromUser(turns, start)
  const sent = turns.length - start
  if (input.drop === 'half') start = fromUser(turns, start + Math.ceil(sent / 2))

  const kept = new Set(turns.slice(start).map((turn) => turn.turnId))
  const messages = pairTools([...history.filter((entry) => kept.has(entry.turnId)), ...current])
  const older = olderResults(messages)
  const leaveOutNext = (): boolean => {
    const result = older.shift()
    if (!result) return false
    const size = Buffer.byteLength(result.text)
    result.text = `[result left out: ${size} bytes]`
    currentBytes += Buffer.byteLength(result.text) - size
    return true
  }
  while (estimateTokens(systemBytes + currentBytes) > most && leaveOutNext());
  let tooBig = false
  // No turn is left to halve, so everything goes that may. Without that, the same request would be sent again.
  if (input.drop === 'half' && sent === 0) {
    tooBig = !leaveOutNext()
    while (leaveOutNext());
  }
  tooBig ||= windowTokens !== null && estimateTokens(currentBytes) > windowTokens
  return { messages, leftOutTurns: start, tooBig }
}

type Result = Extract<Message['parts'][number], { kind: 'tool_result' }>

/** The results that may be left out, oldest first: of the current turn, before its last steps, and longer than the note. */
function olderResults(messages: readonly Message[]): Result[] {
  const input = messages.findLastIndex((message) => message.role === 'user')
  return messages
    .slice(input + 1)
    .filter((message) => message.role === 'tool')
    .slice(0, -WHOLE_STEPS)
    .flatMap((message) => message.parts)
    .filter((part) => part.kind === 'tool_result')
    .filter((part) => Buffer.byteLength(part.text) > LONGEST_NOTE)
}
const LONGEST_NOTE = 48

function sizeOf(messages: readonly Message[]): number {
  let bytes = 0
  for (const { parts } of messages)
    for (const part of parts) {
      if (part.kind === 'text' || part.kind === 'tool_result') bytes += Buffer.byteLength(part.text)
      else if (part.kind === 'tool_call')
        bytes += Buffer.byteLength(part.name) + Buffer.byteLength(JSON.stringify(part.args) ?? '')
    }
  return bytes
}

interface Turn {
  turnId: string
  firstRole: ToolEntry['role']
  bytes: number
}

function turnsOf(history: readonly ToolEntry[]): Turn[] {
  const turns = new Map<string, ToolEntry[]>()
  for (const entry of history) {
    const turn = turns.get(entry.turnId)
    if (turn) turn.push(entry)
    else turns.set(entry.turnId, [entry])
  }
  // Counted as they are sent: a call without a stored result gets one.
  return [...turns].map(([turnId, entries]) => ({
    turnId,
    firstRole: entries[0]!.role,
    bytes: sizeOf(pairTools(entries)),
  }))
}

/** Providers want the first message from the user. A turn that lacks its input can't be the first one, so it is left out. */
function fromUser(turns: Turn[], start: number): number {
  const at = turns.findIndex((turn, i) => i >= start && turn.firstRole === 'user')
  return at === -1 ? turns.length : at
}
