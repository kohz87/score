import { createHash } from 'node:crypto'
import { STEPS_HEAD } from './step-lists/checklist.ts'
import type { StepsAs } from './types.ts'

// PLAN 8.8 (decision 94): a coding agent's role and "Personality and instructions". The block below is the one frame
// every CLI receives; only the way it gets there differs (Claude Code: a file flag; Codex: the first message of a
// session).

export interface Persona {
  name: string
  role: string
  instructions: string
}

/** Identifies the stored instructions text for an edit (the `instructionsEtag` of the contract). */
export function instructionsEtag(text: string): string {
  return createHash('sha256').update(text).digest('hex').slice(0, 16)
}

/**
 * The framed block, or '' when the agent has neither a role nor instructions (then nothing is added anywhere).
 * It says plainly whose words these are and that Score's rules stay in force: the permissions are set by the CLI's
 * own flags, so this text can neither widen nor narrow them.
 */
export function frameOf(persona: Persona): string {
  const role = persona.role.trim()
  const instructions = persona.instructions.trim()
  if (role === '' && instructions === '') return ''
  const lines = [`Your name in this team: ${persona.name}.`]
  if (role) lines.push(`Your role: ${role}`)
  if (instructions) lines.push('The owner’s instructions for you:', '', instructions, '')
  lines.push(
    'These are the owner’s instructions for how you work and talk. Score’s rules still apply: your access level and the folders you must not open are set by Score and these instructions can’t change them.',
  )
  return lines.join('\n')
}

/**
 * Asked of both programs where they do work, so that the person sees the steps (decision 260). Not where an agent only looks, as for the
 * card of a goal: that is one question.
 */
export const OWN_STEPS: Readonly<Record<StepsAs, string>> = {
  tools: `When the work takes several steps, keep your own to-do list and keep it up to date as you go: short names in the
language the person writes in, the step you are at marked as in progress, and one marked done only once it is. Make none for a short
question.`,
  // Codex has no tool for it, so it writes them down (step-lists/checklist.ts).
  items: `When the work takes several steps, write them as a checklist in a message before you begin, and the whole list again after each
step, in this form:

${STEPS_HEAD}
- [x] a step that is done
- [ ] a step that is still open

Keep the line "${STEPS_HEAD}" as it is, in every language: Score shows the person the list under it. Use short names in the language the
person writes in, the same words each time, and tick a step only once it is done. Write none for a short question, and never put that line
above a list that is meant for the person.`,
}

export const withMemory = (frame: string, memory: string): string =>
  [frame, memory].filter(Boolean).join('\n\n')

/** What a session was sent: '' for nothing. Stored per CLI session to find out whether it changed since. */
export function blockHash(frame: string): string {
  return frame === '' ? '' : createHash('sha256').update(frame).digest('hex').slice(0, 32)
}

const SEPARATOR = '\n\n---\n\n'

/** Score's own words for a session that is open already, before the message of the person. */
export const fromScore = (words: string, message: string): string =>
  `From Score, the app you work in, not from the person. It holds from now on; don't answer it:\n\n${words}${SEPARATOR}${message}`

/**
 * The first message of a Codex turn with the instructions in front. `sent` is the hash the session
 * last received ('' for a new session). Unchanged ⇒ the message as it is.
 */
export function promptWithInstructions(options: {
  frame: string
  /** What the agent remembers for every chat. Only a new session gets it. */
  memory?: string
  sent: string
  resumed: boolean
  message: string
}): string {
  const hash = blockHash(options.frame)
  if (!options.resumed)
    return [withMemory(options.frame, options.memory ?? ''), options.message]
      .filter(Boolean)
      .join(SEPARATOR)
  if (hash === options.sent) return options.message
  const update = options.frame
    ? `Your instructions were updated:\n\n${options.frame}`
    : 'Your instructions were updated: the owner removed your role and instructions. Only Score’s rules apply now.'
  return update + SEPARATOR + options.message
}
