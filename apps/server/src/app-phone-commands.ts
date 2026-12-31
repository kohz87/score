import { approvalReasons, UNTIL_TURN_ENDS, type Approval } from '@score/contract'
import { checkCommand } from './domain/engine/command-check/check.ts'
import { isReadable, MAX_SIGNS } from './domain/engine/command-check/names.ts'
import { split } from './domain/engine/command-check/split.ts'
import { isAlike, isAscii, otherSigns } from './phone/api/alike.ts'
import { answeredOnPhone, isCommand } from './telegram/approval-text.ts'
import { isPlainCommand, namesRights } from './telegram/plain-command.ts'

// Which commands Score's app may approve (decision 274): every one that stands there whole and exactly as it is. Where Score can't
// tell what it starts, a line says so; the person decides, with their finger, as they would at the computer. Telegram, where a press
// needs no finger, keeps the strict rule of `plain-command.ts`.

const NOT_ALL_TOLD = 'Score can’t tell everything that this command starts.'
/** Of another tool of a coding program. */
const NOT_ALL_DONE = 'Score can’t tell everything that this does.'

const FOR_THE_JOB =
  'This yes counts for the whole job, not once: its commands may download packages.'
const FOR_THE_TURN =
  'This yes is for this command. The way to the packages stays open until this turn ends.'

/** A yes to downloading is for more than this command, unlike that of every other card. In doubt it is the wider one. */
const isForTurn = (approval: Approval) =>
  approvalReasons(approval)[0]?.startsWith(UNTIL_TURN_ENDS) === true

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

/** Where it runs, and whether it leaves the closed box, comes before anything else. It is the last line of the strict rule. */
const placeFirst = (lines: string[] | null) => lines && [...lines.slice(-1), ...lines.slice(0, -1)]

/** What stands under a command in the app. Null: it is answered on a computer. What is no command keeps the rule it had. */
export function commandOnPhone(approval: Approval): string[] | null {
  try {
    return linesOf(approval)
  } catch {
    // Whatever goes wrong here is about this one card: the others are still to be answered.
    return null
  }
}

/** Nothing but a commit with one message: no variable, no other program, no other option. */
const COMMIT =
  /^(?:cd [\w./-]+ && )?(?:git add [\w./ -]+ && )?git commit -a?m (?:"[^"$`\\]*"|'[^']*')$/

/** Looks like another one, as written or as the shell puts it together: `ex"ä"mple.org`. The message of a commit may name files. */
function mayDeceive(command: string): boolean {
  if (isAscii(command)) return false
  if (COMMIT.test(command)) return isAlike(command, true)
  if (isAlike(command)) return true
  const { commands } = split(command)
  return commands.some(({ tokens, targets }) =>
    [...tokens, ...targets.map(({ word }) => word)].some(({ value }) => isAlike(value)),
  )
}

function linesOf(approval: Approval): string[] | null {
  if (!isCommand(approval)) return placeFirst(answeredOnPhone(approval))
  if (approval.command.length > MAX_SIGNS) return null
  const { command, program } = approval
  // All else that the card needs, and how long it may be: asked with a command as long as this one, which is surely plain.
  const same = { ...approval, command: 'x'.repeat(Buffer.byteLength(command)) }
  const [place, ...facts] = placeFirst(answeredOnPhone(same)) ?? []
  if (place === undefined || command.trim() === '') return null
  const check = checkCommand(command)
  // What Score never runs; and where its reading broke off, nobody knows whether it is one of those.
  if (check.kind === 'blocked' || (check.kind === 'match' && check.partial)) return null
  // Other rights are given at the computer only: this yes would be for all of it.
  if (namesRights(command) || !isReadable(command) || mayDeceive(command)) return null
  if (program?.box !== 'downloads') return [place, ...cares(approval), ...facts]
  const [where, howLong] = isForTurn(approval)
    ? [place.replace('For this job.', () => UNTIL_TURN_ENDS), FOR_THE_TURN]
    : [place, FOR_THE_JOB]
  return [where, howLong, ...cares(approval), ...facts]
}
