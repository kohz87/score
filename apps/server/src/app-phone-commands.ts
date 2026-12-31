import type { Approval } from '@score/contract'
import { checkCommand } from './domain/engine/command-check/check.ts'
import { split } from './domain/engine/command-check/split.ts'
import { isAlike, isAlikeBare, otherSigns } from './phone/api/alike.ts'
import { answeredOnPhone, isCommand } from './telegram/approval-text.ts'
import { isPlainCommand, namesRights } from './telegram/plain-command.ts'
import { bare } from './telegram/plain-numbers.ts'

// Which commands Score's app may approve (decision 273): every one that stands there whole and exactly as it is. Where Score can't
// tell what it starts, a line says so; the person decides, with their finger, as they would at the computer. Telegram, where a press
// needs no finger, keeps the strict rule of `plain-command.ts`.

const NOT_ALL_TOLD = 'Score can’t tell everything that this command starts.'
/** Of another tool of a coding program. */
const NOT_ALL_DONE = 'Score can’t tell everything that this does.'

/** What the person couldn't see to be something else, as the shell reads it. */
function looksLikeAnother(command: string): boolean {
  if (isAlike(command)) return true
  return split(command).commands.some(({ tokens, targets }) =>
    [...tokens, ...targets.map(({ word }) => word)].some(({ raw }) => isAlikeBare(bare(raw))),
  )
}

/** Why care is needed with it, in plain words. */
function cares({ command, title }: Approval): string[] {
  const isTool = title.startsWith('Use ')
  const lines = isTool ? 1 : command.trimEnd().split('\n').length
  const others = otherSigns(command)
  return [
    ...(isPlainCommand(command) ? [] : [isTool ? NOT_ALL_DONE : NOT_ALL_TOLD]),
    ...(lines > 1 ? [`It has ${lines} lines. Each can start something of its own.`] : []),
    ...(others === null ? [] : [others]),
  ]
}

/** What stands under a command in the app. Null: it is answered on a computer. What is no command keeps the rule it had. */
export function commandOnPhone(approval: Approval): string[] | null {
  if (!isCommand(approval)) return answeredOnPhone(approval)
  const { command, program } = approval
  // All else that the card needs, and how long it may be: asked with a command as long as this one, which is surely plain.
  const below = answeredOnPhone({ ...approval, command: 'x'.repeat(Buffer.byteLength(command)) })
  if (below === null || command.trim() === '') return null
  const check = checkCommand(command)
  // What Score never runs; and where its reading broke off, nobody knows whether it is one of those.
  if (check.kind === 'blocked' || (check.kind === 'match' && check.partial)) return null
  // Other rights are given at the computer only: this yes would be for all of it.
  if (namesRights(command) || looksLikeAnother(command)) return null
  // Of a coding program the last line says whether it leaves the closed box. That comes first.
  const [place, facts] = program ? [below.slice(-1), below.slice(0, -1)] : [[], below]
  return [...place, ...cares(approval), ...facts]
}
