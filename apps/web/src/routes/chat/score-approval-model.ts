import type { Approval, ApprovalPlaceKind } from '@score/contract'
import { clock } from '../../live/resolved.ts'

// What the card of a Score agent's question says (RT.R3-16, RT-runtime.md 7.1). Pure, so that every approval a server can
// send can be tried: Approve exists only while the whole call, its place and its reasons are on the card.

export const isScoreApproval = (approval: Pick<Approval, 'origin'>) =>
  approval.origin === 'score-agent'

/** The server's titles (`titleOf` in runtimes/score/tools/card.ts), in one word. Another title is shown as it is. */
const KINDS: Readonly<Record<string, string>> = {
  'Run a command in the sandbox': 'Command',
  'Run a command on this computer': 'Command',
  'Open a web page': 'Web page',
  'Use a tool of an outside server': 'Connector',
}
/** A browser's title names the act and the site, which the call itself says too; the kind is where it would happen. */
const BROWSERS: Partial<Record<ApprovalPlaceKind, string>> = {
  desk: 'Browser',
  'shared-desk': 'Shared browser',
}
export const approvalKind = ({ title, sandbox }: Pick<Approval, 'title' | 'sandbox'>) =>
  (sandbox?.kind && BROWSERS[sandbox.kind]) ?? KINDS[title] ?? title

/**
 * Every reason, one per line of the list. The server sends its title, then `… Warnings: one; two. …`; what doesn't look
 * like that stays whole, so no word of it is lost.
 */
export function approvalReasons({ title, description }: Pick<Approval, 'title' | 'description'>) {
  const [first = '', ...rest] = description.split('\n')
  const text = rest.length > 0 && first === title ? rest.join('\n') : description
  const parts = /^(.*?)Warnings: (.*?)\.((?: It is stopped after [\d.]+ seconds\.)?)$/s.exec(text)
  const lines = parts ? [parts[1]!, ...parts[2]!.split('; '), parts[3]!] : [text]
  return lines.map((line) => line.trim()).filter((line) => line !== '')
}

const PLACES: Record<ApprovalPlaceKind, string> = {
  docker: 'In Docker',
  local: 'On this computer',
  desk: 'In the browser on its own screen',
  'shared-desk': 'In the shared browser, with your sign-ins',
}
export const UNKNOWN_PLACE = 'Score doesn’t know where this would run'
/** Where the call would run, as it was when the agent asked; null when nobody can say. */
export function placeLine({ sandbox }: Pick<Approval, 'sandbox'>): string | null {
  if (!sandbox?.kind) return null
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

/** What `session` covers, in the server's words; null: the button isn't drawn. */
export const jobGrant = (approval: Approval) =>
  approval.choices.includes('session') && canApprove(approval) && approval.grant?.trim()
    ? approval.grant
    : null

/** Many lines, or few that wrap: about what twelve lines of the narrowest card hold. */
const LINES = 12
const NARROW = 36
export const isLongCall = (command: string) =>
  command.split('\n').reduce((sum, line) => sum + Math.max(1, Math.ceil(line.length / NARROW)), 0) >
  LINES

export const waitsUntil = ({ expiresAt }: Pick<Approval, 'expiresAt'>) =>
  expiresAt === null ? null : `Waits until ${clock(expiresAt)}`
