import type { CodeCommand, CodeCommandRest } from '@score/contract'

// The commands of a folder as the terminal shows them (RT.U4-7). Pure.

/** What came after the part that is here already. An older answer changes nothing. */
export function withRest(command: CodeCommand, rest: CodeCommandRest): CodeCommand {
  const { from, piece, state, code, cut, note, endedAt } = rest
  if (rest.id !== command.id || from > command.output.length) return command
  if (command.endedAt !== null && endedAt === null) return command
  const output = command.output.slice(0, from) + piece
  // While it runs the output only grows; at its end the last pieces may be put otherwise.
  if (endedAt === null && output.length < command.output.length) return command
  return { ...command, output, state, code, cut, note, endedAt }
}

export const isUnderWay = ({ state }: Pick<CodeCommand, 'state'>) =>
  state === 'running' || state === 'asking'

/** What stands under the output, when the output alone doesn't say how it went. */
export function endOf({ state, code, cut, note }: CodeCommand): string[] {
  const words = cut ? ['Only a part of the output was kept.'] : []
  if (note !== null) return [...words, note]
  if (state === 'ended' && code !== null && code !== 0)
    return [...words, `Ended with code ${code}.`]
  return words
}

/** Lines for the arrow keys, the oldest first: one that was given twice in a row stands once. */
export const linesGiven = (commands: readonly Pick<CodeCommand, 'command'>[]): string[] =>
  commands.map(({ command }) => command).filter((line, at, all) => line !== all[at - 1])

/** The arrow keys go through the lines given before; past the newest is what the person was typing. */
export interface Recall {
  /** How far back, 0 for one's own text. */
  back: number
  own: string
}
export function recalled(
  lines: readonly string[],
  { back, own }: Recall,
  field: string,
  way: 'older' | 'newer',
): { recall: Recall; field: string } {
  const kept = back === 0 ? field : own
  const next = Math.min(lines.length, Math.max(0, back + (way === 'older' ? 1 : -1)))
  return { recall: { back: next, own: kept }, field: next === 0 ? kept : lines.at(-next)! }
}

/** Two answers about one command: the one that knows more. */
export function further(known: CodeCommand | undefined, next: CodeCommand): CodeCommand {
  if (!known) return next
  if (known.endedAt !== null && next.endedAt === null) return known
  if (next.endedAt === null && known.output.length > next.output.length) return known
  return next
}
export function withCommand(commands: readonly CodeCommand[], next: CodeCommand): CodeCommand[] {
  const known = commands.find(({ id }) => id === next.id)
  if (!known) return [...commands, next]
  return commands.map((one) => (one === known ? further(known, next) : one))
}
