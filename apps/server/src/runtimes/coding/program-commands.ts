import { goalCommand } from '@score/contract'

/** Why a turn may not begin with this command of the program; null: it is none of them. */
export function notInATurn(input: string): string | null {
  // It would run by the program's own rules (decision 240). Nothing but a person makes a goal.
  if (goalCommand(input) !== null) return 'Only you can start a goal: send /goal in the chat.'
  // A run of its own, which only a person begins, never an agent, a schedule or a message from outside.
  if (/^\s*\/compact(?=\s|$)/i.test(input))
    return 'Nothing was compacted: send /compress in the chat, or press “Context” above the message box.'
  return null
}
