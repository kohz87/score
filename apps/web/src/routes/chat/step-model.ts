import type { MessagePart } from '@score/contract'

// RT.U1-2: pure model for one-line steps. A run of consecutive tool calls reads as one group under one head.

/** Where one drawn tool call sits in its run of consecutive calls. */
export type StepPlace = { first: boolean; last: boolean; count: number; running: boolean }

/** The server sends at most this many calls of a reply (`MAX_TOOL_CARDS`); any later ones are left out. */
export const STEP_CAP = 30

/**
 * The part index of the head of the run that calls may be missing from, or null when the reply is under the cap. The cap
 * counts every call, nested ones too, and cuts the tail, so it is the last drawn run.
 */
export function cutRunHead(
  parts: readonly MessagePart[],
  places: ReadonlyMap<number, StepPlace>,
): number | null {
  if (parts.filter((part) => part.kind === 'tool').length < STEP_CAP) return null
  let head: number | null = null
  for (const [index, place] of places) if (place.first) head = index
  return head
}

export type StepEnd = 'running' | 'ok' | 'error' | 'unknown' | 'refused'

/** The server's words for a tool that was cut off (`TOOL_CUT` and `MAYBE_RAN` in runtimes/score), and for one it refused. */
const MAYBE_FINISHED = /whether this finished is unknown/i
const REFUSED: readonly string[] = [
  "The person didn't allow this.",
  "Nobody answered within an hour, so this wasn't allowed.",
  "This is on the team's Never list.",
  'Score never runs this command.',
]

/**
 * How a step ended, as far as anybody knows. `own`: a Score agent's step. Nobody may read "done" there until the server
 * said so: one that never reported back may have finished. A program's step without a report counts as done, as before.
 */
export function stepEnd(
  { status, result }: Extract<MessagePart, { kind: 'tool' }>,
  live: boolean,
  own: boolean,
): StepEnd {
  if (status === 'running') return live ? 'running' : own ? 'unknown' : 'ok'
  if (!own || status === 'ok') return status
  if (MAYBE_FINISHED.test(result ?? '')) return 'unknown'
  return REFUSED.includes(result ?? '') ? 'refused' : 'error'
}

const VERBS: ReadonlyArray<readonly [readonly string[], string]> = [
  [['read', 'read_file', 'view'], 'Read'],
  [['edit', 'multiedit', 'patch', 'apply_patch'], 'Edit'],
  [['write', 'write_file'], 'Write'],
  [['bash', 'shell', 'exec', 'terminal', 'command'], 'Command'],
  [['grep', 'glob', 'search', 'search_files'], 'Search'],
  [['websearch', 'web_search', 'webfetch', 'web_fetch', 'fetch'], 'Web'],
  [['task', 'agent'], 'Agent'],
]

/** The short verb shown in the 66px column. */
export function stepVerb(tool: string): string {
  // Namespaced tools (`mcp__server__read`) are judged by their last segment.
  const cut = tool.includes('__') ? tool.slice(tool.lastIndexOf('__') + 2) : tool
  const key = cut.toLowerCase()
  for (const [names, verb] of VERBS) {
    if (names.includes(key)) return verb
  }
  const words = cut.replace(/[_-]/g, ' ').trim()
  if (words === '') return 'Step'
  return words.charAt(0).toUpperCase() + words.slice(1)
}

/** For each part index that is a drawn tool call: where it sits in its run of consecutive calls. */
export function stepPlaces(
  parts: readonly MessagePart[],
  hidden: ReadonlySet<MessagePart>,
  live: boolean,
): ReadonlyMap<number, StepPlace> {
  const out = new Map<number, StepPlace>()
  let run: { index: number; running: boolean }[] = []

  const flush = (): void => {
    if (run.length === 0) return
    const count = run.length
    const running = live && run.some((call) => call.running)
    run.forEach((call, n) => {
      out.set(call.index, { first: n === 0, last: n === count - 1, count, running })
    })
    run = []
  }

  parts.forEach((part, index) => {
    // A hidden part neither appears nor breaks a run.
    if (hidden.has(part)) return
    if (part.kind === 'tool') {
      run.push({ index, running: part.status === 'running' })
      return
    }
    flush()
  })
  flush()
  return out
}
