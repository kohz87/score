import type { ChatWork, RunningItem, WorkAgent, WorkPause, WorkStep } from '@score/contract'
import { clock, PAUSED } from '../goal/goal-words.ts'
import { keyOf } from '../running/running-model.ts'
import { exchangePauseTitles } from '../room/room-model.ts'
import { nowWords } from './now-words.ts'

// What the card "Work status" shows (decision 260). A tick is what the agent says of its own step, and no more than that.

export const TICK_NOTE = 'A tick means that the agent says so.'
/** The card keeps room for so many lines, whatever the list: its height never changes. */
export const SLOTS = 10
/** A card without a list is as tall as what runs, up to so many. */
export const SMALL_ROWS = 5

export type Mark = 'now' | 'next' | 'done' | 'asks' | 'failed' | 'stopped'
/** What the person is asked, and where it stands. */
export interface Asked {
  kind: 'approval' | 'question' | WorkPause['kind']
  id: string
  roomId: string
}
export interface StepRow {
  kind: 'step'
  key: string
  agentId: string | null
  text: string
  mark: Mark
  /** Said by Score, not by the agent. */
  quiet: boolean
  side: { since: string } | { at: string } | { words: string } | { waitsFor: string } | null
  ask: Asked | null
  /** Its agent's screen is on, and this is the first line that says what the agent does. */
  screen: WorkAgent['screen'] | null
}
export interface RunRow {
  kind: 'run'
  key: string
  agentId: string
  item: RunningItem
  /** No step stands above it. */
  alone: boolean
}
export type Row = StepRow | RunRow
export type SectionName = 'asks' | 'now' | 'open' | 'next' | 'done'
export type Parts = Record<SectionName, Row[]>
export interface Section {
  name: SectionName
  rows: Row[]
  /** Its sub-agents have a second line, with what each does now. */
  two: boolean
  /** How many there are of what can't wait, when not all are shown. */
  of: number | null
}
export const SECTION: Record<SectionName, string> = {
  ...{ asks: 'Waits for you', now: 'Now', open: 'Left open', next: 'Next', done: 'Done' },
}

/** It works, and no step of its list says at what: then its newest step does. */
export const saysNow = ({ state, steps, listIsOver }: WorkAgent): boolean =>
  state === 'works' && (listIsOver || !steps.some((step) => step.state === 'doing'))

const isOver = ({ state }: WorkAgent) => !['works', 'asks', 'waits'].includes(state)

/** Whether more than one has something to tell: then a name stands before each line. */
export function isSeveral(
  { agents, pauses }: Pick<ChatWork, 'agents' | 'pauses'>,
  runs: readonly RunningItem[],
): boolean {
  const told = [
    ...agents.filter(({ total, state }) => total > 0 || state === 'works' || state === 'asks'),
    ...pauses,
    ...runs,
  ]
  return new Set(told.map(({ agentId }) => agentId)).size > 1
}

const pauseWords = ({ kind, reason }: Pick<WorkPause, 'kind' | 'reason'>): string =>
  (kind === 'goal' ? (PAUSED as Record<string, string>)[reason] : exchangePauseTitles[reason]) ??
  'It paused'
export const reasonWords = (reason: WorkPause['reason']): string =>
  (PAUSED as Record<string, string>)[reason] ?? exchangePauseTitles[reason] ?? 'It paused'

const askWords = ({ ask }: WorkAgent) =>
  ask?.text || (ask?.kind === 'question' ? 'Waits for your answer' : 'Waits for your yes')

function stepRow(agent: WorkAgent, step: WorkStep, over: Partial<StepRow>): StepRow {
  return {
    ...{ kind: 'step', key: `${agent.agentId}/${agent.runId}/${step.id}`, agentId: agent.agentId },
    ...{ text: step.text, mark: 'next', quiet: false, side: null, ask: null },
    screen: null,
    ...over,
  }
}

/** One of each list in turn. */
function inTurn<T>(lists: readonly (readonly T[])[]): T[] {
  const most = Math.max(0, ...lists.map(({ length }) => length))
  return Array.from({ length: most }, (_, n) =>
    lists.flatMap((list) => list.slice(n, n + 1)),
  ).flat()
}

/** Every line there is, by what it says of the work. */
export function partsOf(
  { agents, pauses }: Pick<ChatWork, 'agents' | 'pauses'>,
  runs: readonly RunningItem[],
  roomId: string,
): Parts {
  const several = isSeveral({ agents, pauses }, runs)
  const parts: Parts = { asks: [], now: [], open: [], next: [], done: [] }
  const next: StepRow[][] = []
  const done: { at: string; row: StepRow }[] = []
  const runRow = (item: RunningItem, alone: boolean): RunRow => ({
    ...{ kind: 'run', key: keyOf(item), agentId: item.agentId, item, alone },
  })
  for (const agent of agents) {
    const own = runs.filter(({ agentId }) => agentId === agent.agentId)
    const over = isOver(agent) || agent.listIsOver
    const doing = over ? [] : agent.steps.filter(({ state }) => state === 'doing')
    const quiet = (text: string, more: Partial<StepRow> = {}): StepRow => ({
      ...{
        kind: 'step',
        key: `${agent.agentId}/${agent.runId}/now`,
        agentId: agent.agentId,
        text,
        mark: 'now',
      },
      ...{ quiet: true, side: agent.startedAt ? { since: agent.startedAt } : null, ask: null },
      screen: agent.screen ?? null,
      ...more,
    })
    if (agent.state === 'asks') {
      const ask = agent.ask && { kind: agent.ask.kind, id: agent.ask.id, roomId: agent.roomId }
      parts.asks.push({
        ...quiet(doing[0]?.text ?? askWords(agent), {
          mark: 'asks',
          quiet: false,
          side: null,
          ask,
        }),
        key: `${agent.agentId}/asks`,
      })
    } else if (doing.length > 0)
      parts.now.push(
        ...doing.map((step, n) => {
          const waits = agent.state === 'waits' && agent.waitsFor
          const side = waits
            ? { waitsFor: agent.waitsFor! }
            : step.startedAt
              ? { since: step.startedAt }
              : null
          return stepRow(agent, step, {
            mark: 'now',
            side,
            screen: (n === 0 && agent.screen) || null,
          })
        }),
      )
    else if (saysNow(agent) && (several || own.length === 0))
      parts.now.push(
        quiet(
          agent.now !== null
            ? nowWords(agent.now, agent.nowSaid)
            : agent.listIsOver
              ? 'Works, no new list yet'
              : agent.total > 0
                ? 'Between two steps'
                : 'Works, keeps no list',
          // Beside what it does now the time of the whole turn would be taken for that of the step.
          agent.now !== null ? { side: agent.nowSince ? { since: agent.nowSince } : null } : {},
        ),
      )
    const isAlone = doing.length === 0 && !several
    parts.now.push(...own.map((item) => runRow(item, isAlone)))
    const waiting: StepRow[] = []
    for (const step of agent.steps) {
      if (step.state === 'done')
        done.push({
          at: step.doneAt ?? '',
          row: stepRow(agent, step, {
            mark: 'done',
            side: step.doneAt ? { at: step.doneAt } : null,
          }),
        })
      else if (over || step.state === 'left')
        parts.open.push(stepRow(agent, step, step.startedAt ? { side: { words: 'begun' } } : {}))
      else if (step.state === 'to_do') waiting.push(stepRow(agent, step, {}))
    }
    next.push(waiting)
  }
  // Of an agent that isn't in the list any more.
  const known = new Set(agents.map(({ agentId }) => agentId))
  parts.now.push(
    ...runs.filter(({ agentId }) => !known.has(agentId)).map((item) => runRow(item, !several)),
  )
  parts.asks.push(
    ...pauses.map((pause): StepRow => ({
      ...{ kind: 'step', key: `${pause.kind}/${pause.id}`, agentId: pause.agentId },
      ...{ text: pauseWords(pause), mark: 'asks', quiet: false, side: null },
      screen: null,
      ask: { kind: pause.kind, id: pause.id, roomId },
    })),
  )
  parts.next = inTurn(next)
  parts.done = done
    .map((one, n) => ({ ...one, n }))
    .sort((a, b) => b.at.localeCompare(a.at) || b.n - a.n)
    .map(({ row }) => row)
  return parts
}

/**
 * Who waits for the person before all others: work stands still until the answer. Then steps before what runs beside them, and of that a
 * failure first: it waits until it is opened.
 */
const weight = (row: Row) => {
  if (row.kind === 'step') return 1
  if (row.item.state === 'failed') return 2
  return row.item.asks ? 0 : 3
}
function mostOf(rows: readonly Row[], most: number): Row[] {
  if (rows.length <= most) return [...rows]
  const kept = new Set([...rows].sort((a, b) => weight(a) - weight(b)).slice(0, Math.max(0, most)))
  return rows.filter((row) => kept.has(row))
}

/** So many sub-agents at once have a second line; of more, each has one. */
const TWO_MOST = 2
/** Something is told of what it does now. */
export const hasStep = ({ kind, state, step }: RunningItem): boolean =>
  kind === 'agent' && state === 'running' && step !== undefined
/** How many second lines stand under these rows, where so many lines are free. `of`: every row there is, shown or not. */
function secondLines(rows: readonly Row[], of: readonly Row[], left: number): number {
  const count = (all: readonly Row[]) =>
    all.filter((row) => row.kind === 'run' && hasStep(row.item)).length
  const shown = count(rows)
  return count(of) <= TWO_MOST && rows.length + shown < left ? shown : 0
}

const DOES = new Map<string, string>([
  ...([
    ['Reading', 'Reads'],
    ['Writing', 'Writes'],
    ['Editing', 'Changes'],
    ['Running', 'Runs'],
    ['Finding', 'Looks for'],
    ['Searching for', 'Looks for'],
    ['Fetching', 'Reads'],
  ] as const),
])
/** What a sub-agent does now, in the words of the other lines. Of a command that the model gave a name, only the name. */
export function stepWords({ step }: Pick<RunningItem, 'step'>): string {
  if (!step) return 'Starts…'
  const [, does, about] = /^(Searching for|[A-Z][a-z]+ing) (.+)$/s.exec(step) ?? []
  if (!does || !about || !DOES.has(does)) return step
  return does === 'Running' && /^[A-Z][a-z]+ /.test(about) ? about : `${DOES.get(does)} ${about}`
}

/** What stands in the card: never more than `SLOTS` lines, each heading with at least one below it. */
export function cardOf(parts: Parts): Section[] {
  const sections: Section[] = []
  let left = SLOTS
  const put = (name: SectionName, most: number, counts = false) => {
    const rows = parts[name]
    if (rows.length === 0 || left < 2) return
    const shown = mostOf(rows, Math.min(most, left - 1))
    const second = secondLines(shown, rows, left)
    sections.push({
      ...{ name, rows: shown, two: second > 0 },
      of: counts && shown.length < rows.length ? rows.length : null,
    })
    left -= shown.length + 1 + second
  }
  put('asks', 3, true)
  put('now', SMALL_ROWS, true)
  // With so little room what comes next goes before what is done.
  const kept = parts.done.length > 0 && left >= 4 ? Math.min(parts.done.length, 2) + 1 : 0
  put('open', Math.max(1, left - 1 - kept))
  put('next', Math.max(1, Math.min(3, left - 1 - kept)))
  put('done', SLOTS)
  return sections
}

/** Without a list: only what waits and what runs. `more`: so many aren't shown. */
export function smallOf(parts: Parts, notSent: number): { sections: Section[]; more: number } {
  const names = (['asks', 'now'] as const).filter((name) => parts[name].length > 0)
  let left = SLOTS
  const sections = names.map((name) => {
    const rows = mostOf(parts[name], Math.min(SMALL_ROWS, left - 1))
    const second = secondLines(rows, parts[name], left)
    left -= rows.length + 1 + second
    return { name, rows, two: second > 0, of: null }
  })
  const cut = names.map((name, n) => parts[name].length - sections[n]!.rows.length)
  return { sections, more: cut.reduce((sum, count) => sum + count, 0) + notSent }
}

export const countWords = ({ done, total }: Pick<ChatWork, 'done' | 'total'>) =>
  total > 0 ? `${done} of ${total} done` : ''

/** The one line under the list: how it ended, or that the agent changed its list. */
export function noteOf(work: ChatWork, nameOf: (agentId: string) => string): string {
  const { agents } = work
  const told = agents.filter(({ total, state }) => total > 0 || state !== 'waits')
  const newest = (of: WorkAgent[]) =>
    [...of].sort((a, b) => (b.endedAt ?? '').localeCompare(a.endedAt ?? ''))[0]
  const ended = told.filter((agent) => isOver(agent) && agent.endedAt !== null)
  const bad = newest(ended.filter(({ state }) => state !== 'done'))
  if (bad?.endedAt) {
    const at = clock(bad.endedAt)
    if (bad.state === 'restarted') return `Score was restarted at ${at}`
    const isError = bad.state === 'failed'
    return told.length === 1
      ? `${isError ? 'Ended with an error' : 'You stopped it'} at ${at}`
      : `${nameOf(bad.agentId)} ${isError ? 'ended with an error' : 'was stopped'} at ${at}`
  }
  const isAll = told.length > 0 && ended.length === told.length && work.pauses.length === 0
  const last = isAll ? newest(ended)?.endedAt : null
  if (last) return `${work.done < work.total ? 'Ended' : 'Finished'} at ${clock(last)}`
  const changed = agents.flatMap(({ changedAt, listIsOver }) => (changedAt && !listIsOver ? [changedAt] : [])) // prettier-ignore
  const newestChange = changed.sort().at(-1)
  return newestChange ? `List changed at ${clock(newestChange)}` : ''
}

/** For the list of agents: what each does now; null: nothing. */
export function stateWords(work: ChatWork | null, nameOf: (agentId: string) => string) {
  const words = new Map<string, string>()
  for (const { agentId, state, ask, waitsFor } of work?.agents ?? []) {
    if (state === 'works') words.set(agentId, 'works')
    if (state === 'asks')
      words.set(agentId, `waits for your ${ask?.kind === 'question' ? 'answer' : 'yes'}`)
    if (state === 'waits' && waitsFor) words.set(agentId, `waits for ${nameOf(waitsFor)}`)
  }
  return words
}

/** The strip of a room, where Results is hidden: "3 at work", "cc-opus waits for you". */
export function roomWords(work: ChatWork, nameOf: (agentId: string) => string) {
  const asks = [
    ...work.agents.filter(({ state }) => state === 'asks'),
    ...work.pauses.map(({ agentId }) => ({ agentId })),
  ]
  const works = work.agents.filter(({ state }) => state === 'works').length
  if (asks.length === 0) return works > 0 ? { asks: false, words: `${works} at work` } : null
  const [first] = asks
  const who = asks.length === 1 && first?.agentId ? nameOf(first.agentId) : String(asks.length)
  return { asks: true, words: `${who} ${asks.length === 1 ? 'waits' : 'wait'} for you` }
}
