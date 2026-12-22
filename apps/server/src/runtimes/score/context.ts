import { LIMITS, type Entry, type ModelRequest, type ModelTarget } from './types.ts'

/** The part of a model's window that system, history and input may fill together. */
const WINDOW_SHARE = 0.8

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

export function fitHistory(input: {
  system: string
  history: Entry[]
  input: string
  windowTokens: number | null
  /** Not part of the 80% rule: the other 20% of the window is what is left for the answer. */
  maxOutputTokens: number
  drop: 'none' | 'half'
}): { messages: ModelRequest['messages']; leftOutTurns: number; tooBig: boolean } {
  const turns = turnsOf(input.history)
  const inputBytes = Buffer.byteLength(input.input)
  let start = fromUser(turns, 0)
  if (input.windowTokens !== null) {
    const most = input.windowTokens * WINDOW_SHARE
    let bytes = Buffer.byteLength(input.system) + inputBytes
    for (const turn of turns.slice(start)) bytes += turn.bytes
    while (start < turns.length && estimateTokens(bytes) > most) {
      bytes -= turns[start]!.bytes
      start += 1
    }
    start = fromUser(turns, start)
  }
  let tooBig = input.windowTokens !== null && estimateTokens(inputBytes) > input.windowTokens
  if (input.drop === 'half') {
    const sent = turns.length - start
    if (sent === 0) tooBig = true
    start = fromUser(turns, start + Math.ceil(sent / 2))
  }
  const kept = new Set(turns.slice(start).map((turn) => turn.turnId))
  // The roles must take turns: the input of a turn that got no answer is joined with the next one.
  const joined: { role: Entry['role']; texts: string[] }[] = []
  for (const { role, text } of [
    ...input.history.filter((entry) => kept.has(entry.turnId)),
    { role: 'user' as const, text: input.input },
  ]) {
    const last = joined.at(-1)
    if (last?.role === role) last.texts.push(text)
    else joined.push({ role, texts: [text] })
  }
  const messages = joined.map(({ role, texts }) => ({
    role,
    parts: [{ kind: 'text' as const, text: texts.join('\n\n') }],
  }))
  return { messages, leftOutTurns: start, tooBig }
}

interface Turn {
  turnId: string
  firstRole: Entry['role']
  bytes: number
}

function turnsOf(history: Entry[]): Turn[] {
  const turns = new Map<string, Turn>()
  for (const { turnId, role, text } of history) {
    const turn = turns.get(turnId) ?? { turnId, firstRole: role, bytes: 0 }
    turn.bytes += Buffer.byteLength(text)
    turns.set(turnId, turn)
  }
  return [...turns.values()]
}

/** Providers want the first message from the user. A turn that lacks its input can't be the first one, so it is left out. */
function fromUser(turns: Turn[], start: number): number {
  const at = turns.findIndex((turn, i) => i >= start && turn.firstRole === 'user')
  return at === -1 ? turns.length : at
}
