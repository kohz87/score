import { pairTools, resultBytes, type Message, type ToolEntry } from './tool-pairs.ts'
import {
  fatesOf,
  PICTURE_TOKENS,
  pictureRules,
  type Fates,
  type HeldPictures,
  type PersonPicture,
} from './picture-rules.ts'
import { LIMITS, type Entry, type ModelTarget, type ProviderKind, type ToolSpec } from './types.ts'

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

/** The text of one entry. Never more than a request counts for it, so whoever goes by this leaves out nothing that would fit. */
export function entryBytes({ text, calls = [], results = [] }: Entry): number {
  let bytes = calls.length > 0 && text.trim() === '' ? 0 : Buffer.byteLength(text)
  for (const { name, args } of calls)
    bytes += Buffer.byteLength(name) + Buffer.byteLength(JSON.stringify(args) ?? '')
  for (const result of results) bytes += resultBytes(result)
  return bytes
}

/** The size of the tool specs of a request, counted as `toolSpecs` counts them. */
export const specBytes = (specs: readonly ToolSpec[]): number =>
  specs.reduce((bytes, spec) => bytes + Buffer.byteLength(JSON.stringify(spec)), 0)

/** The size of these messages as a request, by Score's own estimate. */
export const requestTokens = (
  system: string,
  messages: readonly Message[],
  toolBytes = 0,
): number => estimateTokens(Buffer.byteLength(system) + toolBytes + sizeOf(messages))

/** What of a request decides which of the person's pictures go. */
export interface Pictured {
  /** The model takes pictures. Left out: they are named and not sent. */
  pictures?: boolean
  kind?: ProviderKind | undefined
  /** Those of the messages that the input holds. */
  inputPictures?: readonly PersonPicture[]
  /** Those that this model gets no more, a tool's too (`held-pictures.ts`). */
  held?: HeldPictures
}
const fatesFor = (
  said: { earlier: readonly ToolEntry[]; own: readonly ToolEntry[] },
  { pictures, kind, held }: Pictured,
  windowTokens: number | null,
): Fates<ToolEntry> => fatesOf(said, pictures ? pictureRules(kind, windowTokens) : null, held)

/** Whether the request, with all earlier turns, passes the share of the window that it may fill. */
export function needsCompaction(
  request: {
    system: string
    toolBytes?: number
    history: readonly Entry[]
    /** Turns that weren't even read, because no model of the turn has room for them. */
    olderTurns: number
    input: string
    steps?: readonly Entry[]
  } & Pictured,
  windowTokens: number | null,
): boolean {
  if (windowTokens === null) return false
  if (request.olderTurns > 0) return true
  const { system, toolBytes = 0, history, input, steps = [] } = request
  let bytes = Buffer.byteLength(system) + toolBytes + Buffer.byteLength(input)
  for (const entry of [...history, ...steps]) bytes += entryBytes(entry)
  const said = { earlier: history, own: [inputEntry(input, request.inputPictures)] }
  for (const own of fatesFor(said, request, windowTokens).values())
    bytes += own.filter((fate) => fate === 'sent').length * PICTURE_BYTES
  return estimateTokens(bytes) > windowTokens * WINDOW_SHARE
}

/** How long a reply to ask for: a small model refuses a request that asks for more than its window can hold. */
export function outputLimit(windowTokens: number | null): number {
  if (windowTokens === null) return LIMITS.maxOutputTokens
  const quarter = Math.floor(windowTokens / 4)
  return Math.max(LIMITS.minOutputTokens, Math.min(LIMITS.maxOutputTokens, quarter))
}

/**
 * The messages of one request. Too much for the window: first the oldest whole turns are left out, then the results of the
 * current turn's older steps, and the summary of the earlier part last, because nothing else says what it says. A call never
 * loses its result, and the input is always there.
 */
export function fitHistory(
  input: {
    system: string
    /** The size of the tool specs that go with the request (`specBytes`). Left out: there are none. */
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
  } & Pictured,
): { messages: Message[]; leftOutTurns: number; tooBig: boolean } {
  const { history, windowTokens, pictures, held } = input
  const current: ToolEntry[] = [
    inputEntry(input.input, input.inputPictures),
    ...(input.steps ?? []),
  ]
  // Once for the whole request: the newest go, so leaving out old turns changes nothing for the others.
  const fates = fatesFor({ earlier: history, own: current }, input, windowTokens)
  const how = { pictures, fates, held }
  const summary = history.find((entry) => entry.standsFor !== undefined) ?? null
  const turns = turnsOf(
    history.filter((entry) => entry !== summary),
    how,
  )
  const systemBytes = Buffer.byteLength(input.system) + (input.toolBytes ?? 0)
  const summaryBytes = summary ? Buffer.byteLength(summary.text) : 0
  const now = pairTools(current, how)
  let currentBytes = sizeOf(now)
  const most = windowTokens === null ? Infinity : windowTokens * WINDOW_SHARE
  let start = fromUser(turns, 0)
  let bytes = systemBytes + summaryBytes + currentBytes
  for (const turn of turns.slice(start)) bytes += turn.bytes
  while (start < turns.length && estimateTokens(bytes) > most) {
    bytes -= turns[start]!.bytes
    start += 1
  }
  start = fromUser(turns, start)
  const sent = turns.length - start
  if (input.drop === 'half') start = fromUser(turns, start + Math.ceil(sent / 2))

  const kept = new Set(turns.slice(start).map((turn) => turn.turnId))
  const sentTurns = history.filter((entry) => kept.has(entry.turnId))
  const messages = pairTools([...sentTurns, ...current], how)
  const older = olderResults(messages, now.filter(isTool).length)
  const leaveOutNext = (): boolean => {
    const result = older.shift()
    if (!result) return false
    const size = Buffer.byteLength(result.text)
    result.text = `[result left out: ${size} bytes]`
    currentBytes += Buffer.byteLength(result.text) - size
    return true
  }
  const tokens = (others: number) => estimateTokens(systemBytes + others + currentBytes)
  while (tokens(summaryBytes) > most && leaveOutNext());
  let keepsSummary = summary !== null && tokens(summaryBytes) <= most
  let tooBig = false
  // No turn is left to halve, so everything goes that may. Without that, the same request would be sent again.
  if (input.drop === 'half' && sent === 0) {
    const shorter = leaveOutNext()
    while (leaveOutNext());
    if (!shorter) {
      tooBig = !keepsSummary
      keepsSummary = false
    }
  }
  tooBig ||= windowTokens !== null && estimateTokens(currentBytes) > windowTokens
  if (summary && keepsSummary) addFirst(messages, summary.text)
  const lost = summary && !keepsSummary ? (summary.standsFor ?? 0) : 0
  return { messages, leftOutTurns: start + lost, tooBig }
}

/** As `pairTools` joins two texts of one role: the first message is always the user's. */
function addFirst([first]: readonly Message[], text: string): void {
  const part = first?.parts[0]
  if (part?.kind === 'text') part.text = `${text}\n\n${part.text}`
}

type Result = Extract<Message['parts'][number], { kind: 'tool_result' }>

/** The results that may be left out, oldest first: of the current turn, before its last steps, and longer than the note. */
function olderResults(messages: readonly Message[], ofThisTurn: number): Result[] {
  return messages
    .filter(isTool)
    .slice(messages.filter(isTool).length - ofThisTurn)
    .slice(0, -WHOLE_STEPS)
    .flatMap((message) => message.parts)
    .filter((part) => part.kind === 'tool_result')
    .filter((part) => Buffer.byteLength(part.text) > LONGEST_NOTE)
}
const LONGEST_NOTE = 48
const isTool = (message: Message): boolean => message.role === 'tool'
const PICTURE_BYTES = PICTURE_TOKENS * 3

const inputEntry = (text: string, pictures?: readonly PersonPicture[]): ToolEntry => ({
  ...{ seq: 0, turnId: '', role: 'user', text },
  ...(pictures?.length ? { pictures } : {}),
})

function sizeOf(messages: readonly Message[]): number {
  let bytes = 0
  for (const { parts } of messages)
    for (const part of parts) {
      if (part.kind === 'text' || part.kind === 'tool_result') bytes += Buffer.byteLength(part.text)
      else if (part.kind === 'image') bytes += PICTURE_BYTES
      else
        bytes += Buffer.byteLength(part.name) + Buffer.byteLength(JSON.stringify(part.args) ?? '')
    }
  return bytes
}

interface Turn {
  turnId: string
  firstRole: ToolEntry['role']
  bytes: number
}

function turnsOf(history: readonly ToolEntry[], how: Parameters<typeof pairTools>[1]): Turn[] {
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
    bytes: sizeOf(pairTools(entries, how)),
  }))
}

/** Providers want the first message from the user. A turn that lacks its input can't be the first one, so it is left out. */
function fromUser(turns: Turn[], start: number): number {
  const at = turns.findIndex((turn, i) => i >= start && turn.firstRole === 'user')
  return at === -1 ? turns.length : at
}
