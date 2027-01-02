import { createHash } from 'node:crypto'
import { STEPS_HEAD } from '@score/contract'
import type { ScreenKind } from '../../desks/types.ts'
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

/**
 * Said to an agent whose screen is switched on, in each turn that has none (DT-25). It holds in every turn, so one with a screen need
 * not take it back, and it never changes from turn to turn: what a program has cached before it stays good.
 */
export const NO_SCREEN_HERE: Readonly<Record<ScreenKind, string>> = {
  desktop: `Score gives you a Linux desktop of your own only in long work, which the person starts with /goal: when you have no tools for it,
say so if you are asked to use it, and don't look for the person's own desktop instead.`,
  browser: `Score gives you a screen with a browser of your own only in long work, which the person starts with /goal: when you have no tools
for it, say so if you are asked to use it, and don't look for the person's own browser instead.`,
}
/** For an open session that was told the above, after the person switched the screen off. */
export const SCREEN_SWITCHED_OFF =
  'The person switched your own screen off. You have none now, in long work neither.'

/**
 * Said where the agent has the tool. It holds without it too, so it is never taken back; and it is the same in every turn, so a session
 * is told once.
 */
export const OWN_NOTES = `What should last beyond this chat goes into your notes in Score, with the tool "remember" of "score_memory", when you have it: not into
a memory folder or file of your own program, which Score doesn't let you write. The person sees these notes, and you get them in later chats; never
put a key or a password there.`

/**
 * Said together with `OWN_STEPS`: what Score draws in a reply (decision 284). A file is shown only from the folder of the turn (273).
 */
export const SHOW_PICTURES = `Score draws charts, diagrams and pages right in your reply, on the web and on the phone. Put a diagram into it as a \`\`\`mermaid block,
and a chart or a page as an \`\`\`html block with one whole page, from <!doctype html> on, that holds its own styles, scripts and data. Nothing is
loaded from the internet there, no library, font or picture either; make it fit a narrow screen, in light and in dark. To show a file, write it on a
line of its own as ![what it shows](folder/picture.png), with its path in the project folder you work in. It has to be a PNG, JPEG, WebP, GIF, SVG
or HTML file in that folder and not in a hidden one: a picture in /tmp isn't seen.`
/** What a session was told before that; it hears the new words once, and nothing else again. */
export const SHOW_PICTURES_BEFORE = `To show the person a picture in your reply, write it on a line of its own as ![what it shows](folder/picture.png), with its path in
the project folder you work in. It has to be a PNG, JPEG, WebP or GIF file in that folder and not in a hidden one: a picture in /tmp isn't seen.`

/** What Score adds to the role and instructions of a turn; '' where it says nothing. */
interface OwnWords {
  steps: string
  screen: string
  notes: string
  pictures: string
}

/** As one text. A session keeps only its hash, so the order stays as it is and a new part goes to the end. */
const ownWords = ({ steps, screen, notes, pictures }: OwnWords): string =>
  [steps, screen, notes, pictures].filter(Boolean).join('\n\n')

/** Which of these words a session has, by the hash that was kept of them. Older words count as none. */
function hasWords(hash: string, now: string): OwnWords {
  for (const steps of [now, ...Object.values(OWN_STEPS), ''])
    for (const screen of ['', ...Object.values(NO_SCREEN_HERE)])
      for (const notes of [OWN_NOTES, ''])
        for (const pictures of [SHOW_PICTURES, SHOW_PICTURES_BEFORE, '']) {
          const words = { steps, screen, notes, pictures }
          if (blockHash(ownWords(words)) === hash) return words
        }
  return { steps: '', screen: '', notes: '', pictures: '' }
}

/**
 * Score's own words for a turn. `steps` '': none are asked for, nor pictures, and what the session has of them stays. `screen` null: the turn has its
 * screen, so nothing is said of it; '': the agent has none switched on.
 */
export function wordsOfTurn(options: {
  steps: string
  screen: string | null
  /** `OWN_NOTES`, or '' in a turn without the tool: what the session has of them stays. */
  notes?: string
  /** The hash of what this session has. */
  sent: string
}): { all: string; news: string; kept: string } {
  const { steps, screen, notes = '', sent } = options
  const has = hasWords(sent, steps)
  const screenNews = screen === null || screen === has.screen ? '' : screen || SCREEN_SWITCHED_OFF
  const pictures = steps === '' ? '' : SHOW_PICTURES
  const news = ownWords({
    steps: steps === has.steps ? '' : steps,
    screen: screenNews,
    notes: notes === has.notes ? '' : notes,
    pictures: pictures === has.pictures ? '' : pictures,
  })
  return {
    all: ownWords({ steps, screen: screen ?? '', notes, pictures }),
    news,
    // Also words of an older version, as long as nothing newer was said.
    kept:
      news === '' && sent !== ''
        ? sent
        : blockHash(
            ownWords({
              steps: steps || has.steps,
              screen: screen ?? has.screen,
              notes: notes || has.notes,
              pictures: pictures || has.pictures,
            }),
          ),
  }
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
