import type { ApprovalPlaceKind } from './sandbox.ts'
import type { ApprovalList } from './approval-lists.ts'
import type { Approval } from './types.ts'

// What the card of a Score agent's question says (RT.R3-16, RT-runtime.md 7.1). Pure, and one text for every place that shows
// such a question whole: the card in Score and the message in Telegram (RT.U5-2).

/** The server's titles (`titleOf` in runtimes/score/tools/card.ts), in one word. Another title is shown as it is. */
const COMMAND = 'Run a command on this computer'
/** The same for one that stays in the closed box, and a check of the project asks about it (decision 266). */
export const COMMAND_IN_BOX = 'Run a command in the box'
/** On every command of a coding program: no check of a text finds all that it does. */
export const NOT_ALL_SEEN = 'Score can’t see everything that a command does.'
/** Of a card about the box of a coding program's commands (decision 266): what it is about, in bold, and what goes with it. */
export function boxWords({
  program,
  sandbox,
}: Pick<Approval, 'program' | 'sandbox'>): { title: string; lines: string[] } | null {
  if (program?.box === 'downloads') return { title: DOWNLOADS, lines: [STAYS_IN] }
  if (!program?.box) return null
  return {
    title:
      program.box === 'stays'
        ? 'Runs in the closed box'
        : 'Runs on this computer as you, outside the box',
    lines: [`Folder: ${sandbox?.folder ?? 'none'}`, NOT_ALL_SEEN],
  }
}
/** The server's title of a card that lets commands of a job download packages. */
export const DOWNLOADS = 'May download packages from the npm registry'
const STAYS_IN = 'For this job. The command stays in the box.'
/** The server's reason where there is no other. A card about the box says it itself. */
export const ASKS_FIRST = 'Each new command on this computer asks first.'
/** The reasons of a card about the box without the two that it says itself; every other word stays. */
export const boxReasons = (approval: Pick<Approval, 'title' | 'description'>) =>
  approvalReasons(approval)
    .map((reason) =>
      reason
        .replace(ASKS_FIRST, () => '')
        .replace(STAYS_IN, () => '')
        .trim(),
    )
    .filter((reason) => reason !== '')
const KINDS: Readonly<Record<string, string>> = {
  'Run a command in the sandbox': 'Command',
  [COMMAND]: 'Command',
  [COMMAND_IN_BOX]: 'Command',
  [DOWNLOADS]: 'Download',
  'Open a web page': 'Web page',
  'Use a tool of an outside server': 'Connector',
  'Write a file': 'File',
  'Change a file': 'File',
}
/** A browser's title names the act and the site, which the call itself says too; the kind is where it would happen. */
const BROWSERS: Partial<Record<ApprovalPlaceKind, string>> = {
  desk: 'Browser',
  'shared-desk': 'Shared browser',
}
export const approvalKind = ({ title, sandbox }: Pick<Approval, 'title' | 'sandbox'>) =>
  (sandbox?.kind && BROWSERS[sandbox.kind]) ?? KINDS[title] ?? title

/** How the reason starts on a card for one download, which a check wants a person to see. Every other card for downloads is for the job. */
export const UNTIL_TURN_ENDS = 'Until this turn ends.'

/**
 * The last line of a card with a list, when words from outside had reached the work: what asks may have been told to. Said as it
 * was when it asked; what came later can't have asked for it.
 */
export const OUTSIDE_READ =
  'Words from mail, the web or other people had reached this work when it asked.'

/**
 * Every reason, one per line of the list. The server sends its title, then `… Warnings: one; two. …`; what doesn't look
 * like that stays whole, so no word of it is lost.
 */
export function approvalReasons({ title, description }: Pick<Approval, 'title' | 'description'>) {
  const [first = '', ...rest] = description.split('\n')
  // A reason of its own, or the one before it would no longer be known for what it is.
  const marked = rest.at(-1) === OUTSIDE_READ
  if (marked) rest.pop()
  const text = rest.length > 0 && first === title ? rest.join('\n') : [first, ...rest].join('\n')
  const parts = /^(.*?)Warnings: (.*?)\.((?: It is stopped after [\d.]+ seconds\.)?)$/s.exec(text)
  const lines = parts ? [parts[1]!, ...parts[2]!.split('; '), parts[3]!] : [text]
  if (marked) lines.push(OUTSIDE_READ)
  return lines.map((line) => line.trim()).filter((line) => line !== '')
}

/** What the gate gives as its reason for every call of a connector. The card's own two sentences say it; any other stays. */
const SAID_ALREADY = new Set([
  'This tool of an outside server asks first.',
  'The connector itself asks before it goes on. What it says are its own words.',
])
export const otherReasons = (reasons: readonly string[]) =>
  reasons.filter((reason) => !SAID_ALREADY.has(reason))

/** Under a list: whose words these are, that it goes outside Score, and until when it waits (null: not said). */
export function listFacts(
  { asks, server, calls }: Pick<ApprovalList, 'asks' | 'server' | 'calls'>,
  until: string | null,
): string {
  const words =
    asks === 'server'
      ? `${server} asks this itself; the names, words and choices are its own. `
      : calls.some(({ names }) => names.length > 0)
        ? `The names are what ${server} told the agent. `
        : ''
  return `${words}This goes to ${server}, outside Score${until === null ? '' : `, and waits until ${until}`}.`
}

const PLACES: Record<ApprovalPlaceKind, string> = {
  docker: 'In Docker',
  local: 'On this computer',
  desk: 'In the browser on its own screen',
  'shared-desk': 'In the shared browser, with your sign-ins',
}
export const UNKNOWN_PLACE = 'Score doesn’t know where this would run'
/** Where the call would run, as it was when the agent asked; null when nobody can say. */
export function placeLine({
  sandbox,
  program,
  list,
}: Pick<Approval, 'sandbox' | 'program' | 'list'>): string | null {
  if (!sandbox?.kind) return null
  // A connector does its work itself, wherever the agent's own commands run (RT.R3-31).
  if (list) return `Goes to the connector ${list.server}, outside the agent’s sandbox`
  // A coding program has none of the sandboxes of Score's own agents (RT.CC-11).
  const box = boxWords({ program, sandbox })
  if (box) return `${box.title}. ${box.lines[0]}`
  if (program)
    return `Runs on this computer as you, outside any sandbox. Folder: ${sandbox.folder ?? 'none'}`
  // A browser has a way out of its own and sees no folder: the agent's network and folder say nothing about it.
  if (BROWSERS[sandbox.kind]) return PLACES[sandbox.kind]
  return [
    PLACES[sandbox.kind],
    `network ${sandbox.network ? 'on' : 'off'}`,
    sandbox.folder ?? 'no folder',
  ].join(' · ')
}

export const canApprove = (approval: Approval) =>
  approval.command.trim() !== '' &&
  placeLine(approval) !== null &&
  approvalReasons(approval).length > 0

/** What `session` covers, in the server's words; null: nobody is offered it. */
export const jobGrant = (approval: Approval) =>
  approval.choices.includes('session') && canApprove(approval) && approval.grant?.trim()
    ? approval.grant
    : null

/** Of a card about the box, what `boxWords` and the agent's own words leave to say. */
export const boxFacts = ({ program, ...rest }: Parameters<typeof programFacts>[0]): string[] =>
  program ? programFacts({ ...rest, title: '', program: { ...program, words: null } }) : []

/** What only the card of a coding program's question has to say (RT.CC-11); empty for every other one. */
export function programFacts({
  title,
  program,
  subagentId,
}: Pick<Approval, 'title' | 'program' | 'subagentId'>): string[] {
  if (!program) return []
  return [
    ...(title === COMMAND || title === COMMAND_IN_BOX ? [NOT_ALL_SEEN] : []),
    ...(program.hides
      ? ['Something that looks like a key is hidden above. What you allow still has it.']
      : []),
    ...(program.words ? [`The agent calls it: “${program.words}”`] : []),
    ...(subagentId ? ['A subagent of this agent asks.'] : []),
  ]
}
