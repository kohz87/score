import type { ChatRunning, RunningItem, RunningTurn } from '@score/contract'

// What the card "Running now", the strip and the window with the output say (decision 246).

/** So many lines in the card before "N more". */
export const CARD_ROWS = 5

export const keyOf = ({ runId, id }: Pick<RunningItem, 'runId' | 'id'>) => `${runId}/${id}`

/** "13 min", "1 h 41 min", "2 days 3 h" */
export function forWords(ms: number): string {
  const minutes = Math.floor(Math.max(0, ms) / 60_000)
  if (minutes < 1) return 'under 1 min'
  const [days, hours, rest] = [Math.floor(minutes / 1440), Math.floor(minutes / 60) % 24, minutes % 60] // prettier-ignore
  if (days > 0) return `${days} ${days === 1 ? 'day' : 'days'}${hours ? ` ${hours} h` : ''}`
  if (hours === 0) return `${rest} min`
  return `${hours} h${rest ? ` ${rest} min` : ''}`
}

const oldestFirst = (a: RunningItem, b: RunningItem) =>
  a.startedAt.localeCompare(b.startedAt) ||
  a.id.localeCompare(b.id, 'en', { numeric: true }) ||
  a.runId.localeCompare(b.runId)

/** What the list shows: what runs, what failed and wasn't opened, and what has just ended while the person looked. */
export function rowsOf(
  { items, over }: Pick<ChatRunning, 'items' | 'over'>,
  just: ReadonlySet<string>,
): RunningItem[] {
  const shown = new Set(items.map(keyOf))
  const ended = over.filter(
    (one) => one.state === 'done' && just.has(keyOf(one)) && !shown.has(keyOf(one)),
  )
  return [...items, ...ended].sort(oldestFirst)
}

export const kindWord = ({ kind }: Pick<RunningItem, 'kind'>) =>
  kind === 'command' ? 'Command' : 'Sub-agent'
export const stateWord = (item: RunningItem): string =>
  item.state === 'done'
    ? 'Done'
    : item.state === 'failed'
      ? 'Failed'
      : item.state === 'stopped'
        ? 'Stopped'
        : item.only
          ? 'Only this keeps the turn open'
          : kindWord(item)

/** The words of the strip's button: "2", "commands", "running". The middle one is left out on a phone. Null: there is nothing. */
export function countOf(items: readonly RunningItem[]): [number, string, string] | null {
  const failed = items.filter((one) => one.state === 'failed')
  const running = items.filter((one) => one.state === 'running')
  const commands = running.filter((one) => one.kind === 'command')
  const say = (of: readonly RunningItem[], state: string): [number, string, string] => {
    const word = of.every((one) => one.kind === 'command')
      ? 'command'
      : of.every((one) => one.kind === 'agent')
        ? 'sub-agent'
        : ''
    return [of.length, word && of.length > 1 ? `${word}s` : word, state]
  }
  if (failed.length > 0) return say(failed, 'failed')
  if (commands.length > 0) return say(commands, 'running')
  return running.length > 0 ? say(running, 'running') : null
}

const DOES: Record<string, string> = {
  ...{ Bash: 'Runs', Read: 'Reads', Edit: 'Changes', Write: 'Writes', Grep: 'Looks for' },
  ...{ Glob: 'Looks for', WebFetch: 'Reads', WebSearch: 'Looks for', Agent: 'Starts', Task: 'Starts' }, // prettier-ignore
}
/** One line about what an ordinary long turn does now. */
export function turnNow(turn: RunningTurn, items: readonly RunningItem[]): string {
  if (turn.state === 'asking') return 'Waits for your answer'
  if (turn.state === 'waiting') {
    const only = items.find((one) => one.only && one.runId === turn.runId)
    const waits = items.some((one) => one.state === 'running' && one.runId === turn.runId)
    if (only) return `Waits for ${only.name} to end`
    return waits ? 'Waits for what runs in the background' : 'Works'
  }
  const [, tool, about] = /^(\w+): (.+)$/s.exec(turn.now ?? '') ?? []
  const does = tool && Object.hasOwn(DOES, tool) ? DOES[tool] : undefined
  if (does) return `${does} ${about}`
  return turn.steps.find((step) => step.state === 'doing')?.text ?? turn.now ?? 'Works'
}

export const stepsWords = ({ steps, stepsLeft }: RunningTurn): string => {
  const all = steps.length + stepsLeft
  // Older ones that aren't sent were done long ago, or they would still be sent.
  const done = steps.filter((step) => step.state === 'done').length + stepsLeft
  return `${done} of ${all} ${all === 1 ? 'step' : 'steps'}`
}
