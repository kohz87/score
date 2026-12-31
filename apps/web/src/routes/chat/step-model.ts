import type { Message, MessagePart } from '@score/contract'
import { handOffWords, type NameOf } from './hand-off-words.ts'
import { isLists } from './own-lists.ts'

// RT.U1-2, RT.U1-37: pure model for the work in a reply. Its consecutive thoughts and steps read as one run under one line.

type StepPart = Extract<MessagePart, { kind: 'tool' }>

/** Consecutive thoughts and steps of a reply, with nothing else drawn between them. */
export type StepRun = {
  /** The part indexes of its thoughts and steps, in their order. */
  members: number[]
  /** How many of them are steps. */
  steps: number
  /** Something in it is under way, or the reply is being written and nothing has followed it yet. */
  working: boolean
  /** The reply is being written and no other run follows: more may still come, also after words of the agent. */
  open: boolean
  /** The cap cut its tail: its count is a floor. */
  cut: boolean
}

/** The server sends at most this many calls of a reply (`MAX_TOOL_CARDS`); any later ones are left out. */
export const STEP_CAP = 30

/** Whether steps of it may still run: also in a part above, while its turn goes on below. The server ends them there with the turn. */
export const mayRun = ({ streaming, goesOn }: Pick<Message, 'streaming' | 'goesOn'>): boolean =>
  streaming || goesOn === true

const isUnderWay = (part: MessagePart): boolean =>
  part.kind === 'tool' && (part.status === 'running' || part.subagent?.status === 'running')

export type StepEnd = 'running' | 'ok' | 'error' | 'unknown' | 'refused'

/** The server's words for a tool that was cut off (`TOOL_CUT` in domain/open-tools.ts, `MAYBE_RAN` in runtimes/score), and for one it refused. */
const MAYBE_FINISHED = /whether this finished is unknown/i
const REFUSED: readonly string[] = [
  "The person didn't allow this.",
  "Nobody answered within an hour, so this wasn't allowed.",
  "This is on the team's Never list.",
  'Score never runs this command.',
]

/**
 * How a step ended, as far as anybody knows. `own`: a Score agent's step. Nobody may read "done" there until the server
 * said so: one that never reported back may have finished. A program's step without a report counts as done, unless its turn was cut off.
 */
export function stepEnd(
  { status, result }: Extract<MessagePart, { kind: 'tool' }>,
  live: boolean,
  own: boolean,
): StepEnd {
  if (status === 'running') return live ? 'running' : own ? 'unknown' : 'ok'
  if (status === 'ok') return status
  if (MAYBE_FINISHED.test(result ?? '')) return 'unknown'
  if (!own) return status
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

/** The runs of a reply. Every drawn thought and step is in exactly one; no other part is in any. */
export function stepRuns(
  parts: readonly MessagePart[],
  hidden: ReadonlySet<MessagePart>,
  live: boolean,
  /** It goes on below: nothing is added here, but a step may still be under way. */
  above = false,
): StepRun[] {
  const runs: StepRun[] = []
  let run: StepRun | null = null
  parts.forEach((part, index) => {
    // A hidden part neither appears nor breaks a run.
    if (hidden.has(part)) return
    if (part.kind !== 'tool' && part.kind !== 'thinking') {
      run = null
      return
    }
    if (run === null) {
      run = { members: [], steps: 0, working: false, open: false, cut: false }
      runs.push(run)
    }
    run.members.push(index)
    if (part.kind === 'tool') {
      run.steps += 1
      if ((live && part.status === 'running') || (above && isUnderWay(part))) run.working = true
    }
  })
  // The cap counts every call, nested ones too, and cuts the tail: they are missing from the last run that has steps.
  if (parts.filter((part) => part.kind === 'tool').length >= STEP_CAP) {
    const last = runs.findLast((item) => item.steps > 0)
    if (last) {
      last.cut = true
      if (live) last.working = true
    }
  }
  const last = runs.at(-1)
  if (live && last) {
    last.open = true
    // Still set: nothing was drawn after its last member.
    if (run !== null) last.working = true
  }
  return runs
}

/** Up to this many steps stand open while the work goes on. */
export const STANDS_OPEN = 3

/** What a person hasn't opened or closed: folded, but for a short run that is still under way. */
export const startsOpen = (run: StepRun) => run.open && run.steps <= STANDS_OPEN

/** How the steps of a run ended that didn't end well, in the words of the run's line; null when all did. */
export function runTrouble(ends: readonly StepEnd[]): string | null {
  const count = (end: StepEnd) => ends.filter((item) => item === end).length
  const [failed, refused, unknown] = [count('error'), count('refused'), count('unknown')]
  const said = [
    failed > 0 && `${failed} failed`,
    refused > 0 && `${refused} not allowed`,
    unknown > 0 && `${unknown} may have finished`,
  ].filter((words) => words !== false)
  return said.length > 0 ? said.join(' · ') : null
}

/** Long enough for the widest line; what doesn't fit is cut by the page. */
const WORDS_MAX = 200

/** The first words of a thought, without the marks some engines write around them. */
export function firstWords(text: string): string {
  const line = text.split('\n').find((item) => /[\p{L}\p{N}]/u.test(item)) ?? ''
  const words = line
    .replace(/\*\*|__|`/g, '')
    .replace(/^[\s#>*-]+/, '')
    .trim()
  return words.slice(0, WORDS_MAX)
}

/** What a coding program does with its notes comes in words already: "Remembers: Uses tabs". */
const OF_NOTES =
  /^((?:Remembers|Forgets|Suggests|Suggests to forget|Looks in its notes for):) (.+)$/s

/** A step in its two columns: what was done, and to what. */
export function stepSays(
  part: StepPart,
  nameOf: NameOf,
): { verb: string; target: string; uncut?: true } {
  const [, verb, target] = (part.tool === 'memory' && OF_NOTES.exec(part.args ?? '')) || []
  // "Suggests" cut short would read like a note that was made: these words stand whole.
  if (verb && target) return { verb, target, uncut: true }
  // Codex sends MCP calls with no arguments: the full name is then the only thing that tells them apart.
  return handOffWords(part, nameOf) ?? { verb: stepVerb(part.tool), target: part.args || part.tool }
}

function stepWords(part: StepPart, nameOf: NameOf) {
  const { verb, target } = stepSays(part, nameOf)
  return `${verb} ${part.subagent?.description || target}`.replace(/\s+/g, ' ').slice(0, WORDS_MAX)
}

/** What the agent is at in a run that goes on, in a few words. Null when Score can't tell: the cap left it out. */
export function currentStep(
  parts: readonly MessagePart[],
  run: StepRun,
  nameOf: NameOf,
): string | null {
  const members = run.members.map((index) => parts[index]!)
  const running = members.findLast((part) => part.kind === 'tool' && part.status === 'running')
  if (running?.kind === 'tool') return stepWords(running, nameOf)
  const beside = run.open ? undefined : members.findLast(isUnderWay)
  if (beside?.kind === 'tool') return stepWords(beside, nameOf)
  if (run.cut) return null
  const last = members.findLast((part) => !isLists(part))
  return last?.kind === 'tool' ? stepWords(last, nameOf) : 'Thinking…'
}
