import { goalTurns } from '@score/contract'
import type { GoalAgent, GoalEnd, GoalLineView, GoalPart, GoalPauseReason, GoalView, GoalWork, LongWork } from '@score/contract' // prettier-ignore

import { dayWords } from './goal-form-model.ts'

// What the strip, the tree and the cards say, from what the server tells of a goal.

/** "18:00", with the day when it isn't today's. */
export const clock = (iso: string) => {
  const time = new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  const day = dayWords(iso, new Date())
  return day === 'today' ? time : `${time} ${day}`
}

/** "Round 4 of 10", "Round 4, until 18:00", "Round 4, until you stop it". */
export function roundWords({ round, end }: Pick<GoalView, 'round' | 'end'>): string {
  if (round === 0) return 'It starts'
  return `Round ${round}${
    end.kind === 'rounds' ? ` of ${end.rounds}` : end.kind === 'time' ? `, until ${clock(end.at)}` : ', until you stop it' // prettier-ignore
  }`
}

/** What so many rounds mean, beside their number (decision 257). */
export function turnsWords(
  rounds: number | null,
  agents: number,
  /** The round that runs. */ round = 0,
): string {
  if (rounds === null || agents === 0) return 'rounds'
  const [word, who] = [rounds === 1 ? 'round' : 'rounds', agents === 1 ? 'agent' : 'agents']
  if (round === 0)
    return `${word}, at most ${goalTurns(rounds, agents)} turns with ${agents} ${who}`
  // Rounds before may have had other agents, so only what is still to come is counted.
  if (rounds <= round) return word
  return `${word}, at most ${goalTurns(rounds - round, agents)} more turns after round ${round} with ${agents} ${who}`
}

export const endWords = (end: GoalEnd): string =>
  end.kind === 'rounds'
    ? `After ${end.rounds} ${end.rounds === 1 ? 'round' : 'rounds'} at most`
    : end.kind === 'time'
      ? `At ${clock(end.at)}`
      : 'When you stop it'

/** The parts while the agent at work stands still until the person says something: it waits, and so do its own sub-agents. */
export const partsWaiting = (
  parts: readonly GoalPart[],
  agentId: string,
  waitsFor: 'your yes' | 'your answer',
): GoalPart[] =>
  parts.map((part) =>
    part.state === 'working' && part.agentId === agentId
      ? { ...part, state: 'waits', waitsFor: part.own ? null : waitsFor }
      : part,
  )

/** "4 working · 1 waits"; empty before anybody has a part. An agent that waits counts once, without its own sub-agents. */
export function countWords(parts: readonly GoalPart[]): string {
  const count = (state: GoalPart['state']) => parts.filter((part) => part.state === state)
  const [working, waits] = [
    count('working').length,
    count('waits').filter(({ own }) => !own).length,
  ]
  return [working ? `${working} working` : '', waits ? `${waits} ${waits === 1 ? 'waits' : 'wait'}` : ''] // prettier-ignore
    .filter(Boolean)
    .join(' · ')
}

const list = (names: string[]) =>
  names.length < 2 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`

/** "1 file changed" */
export const filesWords = (count: number) =>
  count === 0 ? 'No file changed' : `${count} ${count === 1 ? 'file' : 'files'} changed`

/** An agent's words without what it only tells Score about the goal; the round's line says that. */
export const withoutGoalBlocks = (text: string): string =>
  text.includes('```score-goal')
    ? text.replace(/```score-goal[^\n]*(?:\n[\s\S]*?(?:\n```|$)|$)/g, '').trimEnd()
    : text

const gigabytes = (bytes: number) => (bytes / 1024 ** 3).toFixed(1)
/** What it waits for, what Score itself does, or the agent and what its program tells of the turn. */
export function lineNow(
  parts: readonly GoalPart[],
  work: GoalWork | null,
  run: LongWork | null,
): string {
  if (work?.waitsUntil) return `Waits for the plan’s limit, until ${clock(work.waitsUntil)}`
  if (work?.waitsMemory) return work.waitsMemory
  if (work?.waitsShort) return 'Waits a minute: many programs started'
  if (work?.now?.kind === 'packages') {
    const { done, total } = work.now
    return `Copying the installed packages${total > 0 ? `: ${gigabytes(done)} of ${gigabytes(total)} GB` : ''}`
  }
  if (work?.now?.kind === 'prepare') return `Score runs ${work.now.command}`
  if (work?.now?.kind === 'checks') return 'Score runs the checks'
  const commands = run?.commands.filter(({ state }) => state === 'running').length ?? 0
  const unread = work?.unread ?? 0
  if (run?.state === 'asking' && work?.now?.kind === 'agent')
    return `${work.now.name} waits for your answer`
  const step = run?.steps.find(({ state }) => state === 'doing')?.text
  return [
    nowWords(parts),
    step ?? '',
    commands ? `${commands} ${commands === 1 ? 'command' : 'commands'} running` : '',
    unread ? `${unread} ${unread === 1 ? 'message' : 'messages'} for the next step` : '',
  ]
    .filter(Boolean)
    .join(' · ')
}

/** One line about what happens now. */
export function nowWords(parts: readonly GoalPart[]): string {
  const working = parts.filter(({ state }) => state === 'working')
  const names = [...new Set(working.filter(({ own }) => !own).map(({ name }) => name))]
  const own = working.filter((part) => part.own)
  const owners = [...new Set(own.map(({ name }) => name))]
  if (names.length === 0 && owners.length === 0) return 'The next part starts soon'
  const only = names.length === 0 ? owners : names
  if (only.length > 1) return `${list(only)} work`
  const subs = own.filter(({ name }) => name === only[0]).length
  return `${only[0]} works${subs ? ` with ${subs} ${subs === 1 ? 'sub-agent' : 'sub-agents'}` : ''}`
}

export const PART_WORDS: Record<GoalPart['state'], string> = {
  ...{ waits: 'waits', working: 'works', done: 'done', failed: 'did not finish' },
  stopped: 'stopped',
}

/** The parts below each other as they were given. A part whose giver doesn't stand before it stands at the top: none is left out. */
export interface PartNode {
  part: GoalPart
  below: PartNode[]
}
export function partTree(parts: readonly GoalPart[]): PartNode[] {
  const nodes = new Map<string, PartNode>()
  const top: PartNode[] = []
  for (const part of parts) {
    const node = { part, below: [] }
    ;(nodes.get(part.parentId ?? '')?.below ?? top).push(node)
    nodes.set(part.id, node)
  }
  // An agent's own sub-agents come before the next agent, as they work inside its part.
  const ordered = (list: PartNode[]): PartNode[] =>
    [...list.filter(({ part }) => part.own), ...list.filter(({ part }) => !part.own)].map(
      ({ part, below }) => ({ part, below: ordered(below) }),
    )
  return ordered(top)
}

export const LINE_MARKS: Record<GoalLineView['state'], { mark: string; words: string }> = {
  met: { mark: '✓', words: 'Met' },
  not_met: { mark: '×', words: 'Not met' },
  // No tick: nobody but the one who did the work has looked.
  says: { mark: '○', words: 'Says so itself' },
  stale: { mark: '✓', words: 'Not checked since the last change' },
  unchecked: { mark: '○', words: 'Not checked yet' },
}

/** Who found what: "Birch saw it in round 5", or what a command said. */
export function evidence(line: GoalLineView): string {
  if (line.state === 'unchecked') return ''
  const round = line.round === null ? '' : ` in round ${line.round}`
  const who = line.by === null ? '' : `${line.by} ${line.state === 'says' ? 'says so' : line.state === 'not_met' ? 'looked' : 'saw it'}${round}` // prettier-ignore
  return [who, line.note ?? ''].filter(Boolean).join(': ')
}

export const PAUSED: Record<GoalPauseReason, string> = {
  ...{ you: 'You stopped it', brake: 'It gets nowhere, so it paused' },
  ...{ limit: 'A plan’s limit is used up, so it paused', asks: 'It waits for your answer' },
  ...{ step: 'A step failed, so it paused', problem: 'It can’t go on yet, so it paused' },
  restart: 'Score was started again, so the goal paused',
}

/** What the person can do about it, where the reason alone doesn't say. "Go on" does the step again that stood last. */
export const PAUSED_THEN: Partial<Record<GoalPauseReason, string>> = {
  brake: 'You can write below what it should try.',
  asks: 'You can write below, then go on.',
  step: '“Go on” tries this step once more. What was done before it stays. You can also write below what it should do instead.',
  restart: '“Go on” goes on where it stood. What was done before it stays.',
  problem: '“Go on” tries again. Put it right first, or write below what it should do instead.',
}

/** "7 h 27 min". */
export function lasted(from: string, to: string): string {
  const minutes = Math.max(0, Math.round((Date.parse(to) - Date.parse(from)) / 60_000))
  const hours = Math.floor(minutes / 60)
  return hours ? `${hours} h ${minutes % 60} min` : `${minutes} min`
}

type InRoom = GoalView['room']
export const THIS_GOAL = 'for this goal only'
/** From outside of the goal's room: it works for this goal, and never becomes a member (decision 257). */
export const isGuest = (room: InRoom, agentId: string): boolean =>
  !!room && !room.members.includes(agentId)

export const agentWords = (
  { agentId, starts, screen }: Pick<GoalAgent, 'agentId' | 'starts' | 'screen'>,
  room: InRoom = null,
): string[] => [
  ...(starts ? ['starts'] : []),
  ...(isGuest(room, agentId) ? [THIS_GOAL] : []),
  ...(screen ? [screen] : []),
]
