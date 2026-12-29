import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { APP_COMMANDS_MAX, type GoalCommands } from '@score/contract'
import { folderOfChat } from '../../../code/copies/copy-chat.ts'
import { HttpError } from '../../../errors.ts'
import { appCommandProblem } from '../../../work-apps/settings.ts'
import type { AppCommand } from '../../../work-apps/types.ts'
import { realOf } from '../asks/files.ts'
import { foldersOf, LIST_MOST } from './list-store.ts'
import { isListed, listRefusal, programKnown, type ListEntry } from './list-rule.ts'
import { scriptRefusal } from './list-scripts.ts'

// What Score itself may run for a goal: for "Done when" (decision 245), to prepare its copy (decision 253) and before its app
// starts (decision 252): the person's one list for each project. Its rules and its comparison are those of "Commands without
// asking"; before the app, words of database tools are fine too. Who may write it is `http/goal-commands.ts`.

type Row = GoalCommands['commands'][number]
const isForApp = ({ runs }: Pick<Row, 'runs'>) => runs === 'app' || runs === 'new'
const rowsIn = (sqlite: DatabaseSync, folder: string): Row[] =>
  (
    sqlite
      .prepare(
        `SELECT id, command, folder, runs FROM goal_commands WHERE folder = ? AND removed_at IS NULL
       ORDER BY added_at, rowid`,
      )
      .all(folder) as unknown as Omit<Row, 'known'>[]
  ).map((row) => ({ ...row, known: programKnown(row.command, isForApp(row)) }))

/** The lists of the folders this agent works in. */
export function goalCommandsOf(sqlite: DatabaseSync, agentId: string): GoalCommands {
  const folders = foldersOf(sqlite, agentId)
  if (!folders.length) throw new HttpError(404, 'not_found', 'Couldn’t find that coding agent.')
  return { folders, commands: folders.flatMap((folder) => rowsIn(sqlite, folder)) }
}

/** Only after the security password. The rules are read here, whoever asks. */
export function addGoalCommand(
  sqlite: DatabaseSync,
  agentId: string,
  entry: ListEntry & Pick<Row, 'runs'>,
  now: string,
): void {
  const refused = isForApp(entry)
    ? appCommandProblem(entry.command, entry.folder)
    : (listRefusal(entry.command) ?? scriptRefusal(entry.command, entry.folder))
  if (refused !== null) throw new HttpError(422, 'unsupported', refused)
  if (!foldersOf(sqlite, agentId).includes(entry.folder))
    throw new HttpError(422, 'unsupported', 'This agent doesn’t work in that folder.')
  const rows = rowsIn(sqlite, entry.folder)
  if (rows.some((row) => row.runs === entry.runs && isListed(row, entry))) return
  if (isForApp(entry)) {
    const before = rows.filter(isForApp)
    if (before.some((row) => isListed(row, entry)))
      throw new HttpError(
        409,
        'conflict',
        'This already runs before the app. Remove it there first.',
      )
    if (before.length >= APP_COMMANDS_MAX)
      throw new HttpError(409, 'conflict', `At most ${APP_COMMANDS_MAX} commands run before the app. Remove one first.`) // prettier-ignore
  }
  if (rows.length >= LIST_MOST)
    throw new HttpError(409, 'conflict', `The list holds ${LIST_MOST} commands. Remove one first.`)
  sqlite
    .prepare(
      'INSERT INTO goal_commands (id, folder, command, runs, added_at) VALUES (?, ?, ?, ?, ?)',
    )
    .run(randomUUID(), entry.folder, entry.command, entry.runs, now)
}

/** Only from the lists of this agent's folders. */
export function removeGoalCommand(sqlite: DatabaseSync, agentId: string, id: string, now: string) {
  if (goalCommandsOf(sqlite, agentId).commands.some((row) => row.id === id))
    sqlite.prepare('UPDATE goal_commands SET removed_at = ? WHERE id = ?').run(now, id)
}

/**
 * The real folder of the project that this chat works on, or null: this agent has no copy of a project there. `copy`: a goal in a room
 * stays with the project it began in, whoever takes over.
 */
export function goalFolder(
  sqlite: DatabaseSync,
  agentId: string,
  jobId: string,
  copy?: string,
): string | null {
  const made = copy
    ? sqlite.prepare('SELECT source FROM work_copies WHERE root = ?').get(copy)
    : undefined
  if (made) return String(made['source'])
  try {
    return realOf(folderOfChat(sqlite, { agentId, jobId }).chosen)
  } catch (error) {
    if (error instanceof HttpError) return null
    throw error
  }
}
/** What stands on the project's list now, for `GoalServices`. */
const listFor =
  (runs: Row['runs']) =>
  (sqlite: DatabaseSync, agentId: string, jobId: string, copy?: string): string[] => {
    const folder = goalFolder(sqlite, agentId, jobId, copy)
    if (folder === null) return []
    // The rules of now: they may have become stricter since it was added. Its script is read in the copy, right before it runs.
    return rowsIn(sqlite, folder)
      .filter((row) => row.runs === runs)
      .map(({ command }) => command)
      .filter((command) => listRefusal(command) === null)
  }
export const goalCommands = listFor('check')
export const prepareCommands = listFor('start')
/** What runs before the app of a project, by its real folder: in the order it was added. */
export const appCommands = (sqlite: DatabaseSync, folder: string): AppCommand[] =>
  rowsIn(sqlite, folder)
    .filter(isForApp)
    .map(({ command, runs }) => ({ command, onlyNew: runs === 'new' }))
