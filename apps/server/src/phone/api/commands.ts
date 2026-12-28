import { goalCommand } from '@score/contract'

// Which words behind a slash a phone may begin a message with (decision 232, review of A0). Written out by hand, and only what is over
// with the message itself: what goes on after it (a repeating job, a task, something remembered) would outlive "Remove". Whatever isn't
// here is refused, also a command of a coding agent's own program, which reads the message as it stands.

const HERE = null
const TASKS = 'Give the task in the app under Tasks.'
const CHAT = 'Open this chat in Score on your computer.'

export const PHONE_COMMANDS: Readonly<Record<string, string | null>> = {
  /** The model for this one message. */
  model: HERE,
  assign: TASKS,
  goal: 'Write the goal in Score on your computer.',
  routine: 'Make the repeating job in Score on your computer, under Repeating.',
  remember: 'Tell it in Score on your computer.',
  skill: 'Open the agent’s page in Score on your computer.',
  run: 'Start the run in Score on your computer.',
  orchestrate: 'Start the run in Score on your computer.',
  ...{ new: CHAT, rename: CHAT, done: CHAT, reopen: CHAT, lead: CHAT, add: CHAT, remove: CHAT },
  ...{ subagents: CHAT, workspace: CHAT, effort: CHAT, compress: CHAT, usage: CHAT, status: CHAT },
}
const OTHER = 'Use Score on your computer, or put a word in front of it if you only mean the text.'

const refusal = (name: string, where: string | null | undefined) =>
  `/${name.slice(0, 40)} doesn’t work from the phone. ${where}`

/** Null: this message may go. Otherwise the sentence that says where to do it. */
export function refusedCommand(text: string): string | null {
  // The only one that Score also reads behind a name (decision 240).
  if (goalCommand(text) !== null) return refusal('goal', PHONE_COMMANDS['goal'])
  const [, name, rest = ''] = /^\s*\/([^\s/]+)(?:\s+([\s\S]*))?$/u.exec(text) ?? []
  if (name === undefined) return null
  const where = Object.hasOwn(PHONE_COMMANDS, name) ? PHONE_COMMANDS[name] : OTHER
  if (where !== HERE) return refusal(name, where)
  // What comes after `/model x` is the message that the agent gets.
  return refusedCommand(rest.replace(/^\S+\s*/u, ''))
}
