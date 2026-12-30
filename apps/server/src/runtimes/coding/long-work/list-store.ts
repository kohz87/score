import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { LongCommand } from '@score/contract'
import { HttpError } from '../../../errors.ts'
import { projectFoldersOf } from '../../../domain/workspaces.ts'
import type { AskedQuestion } from '../asks/ask-session.ts'
import { realOf } from '../asks/files.ts'
import { getCodingAgent } from '../store.ts'
import { isListed, listRefusal, plainCall, programKnown, type ListEntry } from './list-rule.ts'
import { scriptRefusal } from './list-scripts.ts'

// The list "Allowed outside the box" in the database (decision 245): who may write it is `http/long-work-settings.ts` and a
// card's answer with the password (`http/approvals.ts`); `scripts/long-work-door-static.test.mjs` holds that.

/** So many commands an agent can have on its list. */
export const LIST_MOST = 100

interface Row {
  id: string
  command: string
  folder: string
  used_at: string | null
}
const rowsOf = (sqlite: DatabaseSync, agentId: string): Row[] =>
  sqlite
    .prepare(
      `SELECT id, command, folder, used_at FROM long_commands WHERE agent_id = ? AND removed_at IS NULL
       ORDER BY added_at, rowid`,
    )
    .all(agentId) as unknown as Row[]

export const commandsOf = (sqlite: DatabaseSync, agentId: string): LongCommand[] =>
  rowsOf(sqlite, agentId).map(({ id, command, folder, used_at }) => ({
    ...{ id, command, folder, usedAt: used_at, known: programKnown(command) },
  }))

/**
 * The place in the project that a folder in one of Score's own copies stands for: by the record Score made with the copy, never by a
 * name, so another clone is no copy. The folder itself otherwise.
 */
export function originalOf(sqlite: DatabaseSync, folder: string): string {
  const rows = sqlite
    .prepare("SELECT root, source FROM work_copies WHERE state = 'ready'")
    .all() as unknown as { root: string; source: string }[]
  const copy = rows.find(({ root }) => folder === root || folder.startsWith(`${root}/`))
  if (!copy) return folder
  const place = copy.source + folder.slice(copy.root.length)
  // Without a way through a link: that would be another folder than the one that was approved.
  return realOf(place) === place ? place : folder
}

/** Where a command can be allowed: the agent's own folder first, then the projects it is in. The real ones. */
export function foldersOf(sqlite: DatabaseSync, agentId: string): string[] {
  const agent = getCodingAgent(sqlite, agentId)
  if (!agent) return []
  return [...new Set([agent.workspace, ...projectFoldersOf(sqlite, agentId)].map(realOf))]
}

/** Only after the security password. The rules are read here, whoever asks. */
export function addCommand(
  sqlite: DatabaseSync,
  agentId: string,
  { command, folder }: ListEntry,
  now: string,
): void {
  const refused = listRefusal(command) ?? scriptRefusal(command, folder)
  if (refused !== null) throw new HttpError(422, 'unsupported', refused)
  const rows = rowsOf(sqlite, agentId)
  if (!foldersOf(sqlite, agentId).includes(folder))
    throw new HttpError(422, 'unsupported', 'This agent doesn’t work in that folder.')
  if (rows.some((row) => isListed(row, { command, folder }))) return
  if (rows.length >= LIST_MOST)
    throw new HttpError(409, 'conflict', `The list holds ${LIST_MOST} commands. Remove one first.`)
  sqlite
    .prepare(
      'INSERT INTO long_commands (id, agent_id, command, folder, added_at) VALUES (?, ?, ?, ?, ?)',
    )
    .run(randomUUID(), agentId, command, folder, now)
}

export const removeCommand = (sqlite: DatabaseSync, agentId: string, id: string, now: string) =>
  sqlite
    .prepare(
      'UPDATE long_commands SET removed_at = ? WHERE id = ? AND agent_id = ? AND removed_at IS NULL',
    )
    .run(now, id, agentId)

/** `beside`: it would run in the background. */
export type OnList = ListEntry & { beside: boolean }

/** The question as an entry of the list, or null: only an ordinary one, for a plain command, about the folder it is in. */
export function entryOf(question: AskedQuestion, turnFolder: string): OnList | null {
  // Not said why it asks, or a check or rule of the project does: then a person looks each time.
  if (question.why?.kind !== 'other') return null
  const call = plainCall(question.tool, question.input)
  const at = question.from?.folder ?? turnFolder
  return call && !question.from?.own && realOf(at) === at ? { ...call, folder: at } : null
}

/** For the caller's `durableTx`: whether the list allows exactly this. The "allow" is on disk before the program hears it. */
export function allowByList(
  sqlite: DatabaseSync,
  { runId, agentId, toolUseId }: { runId: string; agentId: string; toolUseId: string },
  asked: OnList,
  now: string,
): boolean {
  const agent = getCodingAgent(sqlite, agentId)
  // As its package.json is now, also in a copy.
  if (scriptRefusal(asked.command, asked.folder) !== null) return false
  if (!agent?.longWork || (asked.beside && !agent.longBackground)) return false
  const original = { ...asked, folder: originalOf(sqlite, asked.folder) }
  const row = rowsOf(sqlite, agentId).find((one) => isListed(one, asked) || isListed(one, original))
  if (!row) return false
  sqlite
    .prepare(
      'INSERT INTO coding_list_allows (run_id, tool_use_id, command_id, at) VALUES (?, ?, ?, ?)',
    )
    .run(runId, toolUseId, row.id, now)
  sqlite.prepare('UPDATE long_commands SET used_at = ? WHERE id = ?').run(now, row.id)
  return true
}

/** With the card: what "always for this agent" would add. Not for a folder the agent has only for this one piece of work. */
export function offerOnCard(
  sqlite: DatabaseSync,
  agentId: string,
  approvalId: string,
  entry: ListEntry,
): void {
  const folder = originalOf(sqlite, entry.folder)
  if (!foldersOf(sqlite, agentId).includes(folder)) return
  if (scriptRefusal(entry.command, folder) !== null) return
  sqlite
    .prepare('INSERT INTO coding_ask_commands (approval_id, command, folder) VALUES (?, ?, ?)')
    .run(approvalId, entry.command, folder)
}
export const offeredOn = (sqlite: DatabaseSync, approvalId: string): ListEntry | null =>
  (sqlite
    .prepare('SELECT command, folder FROM coding_ask_commands WHERE approval_id = ?')
    .get(approvalId) as ListEntry | undefined) ?? null

/** A card's "always for this agent", after the password: in the write that takes the yes. */
export function addFromCard(
  sqlite: DatabaseSync,
  { id, agentId }: { id: string; agentId: string },
  now: string,
): void {
  const offered = offeredOn(sqlite, id)
  if (!offered) throw new HttpError(400, 'validation_error', 'That choice isn’t offered for this.')
  addCommand(sqlite, agentId, offered, now)
}
