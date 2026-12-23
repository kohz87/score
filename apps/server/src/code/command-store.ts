import type { DatabaseSync } from 'node:sqlite'
import {
  CodeCommandSchema,
  CodeCommandStateSchema,
  FolderRefSchema,
  type CodeCommand,
  type FolderRef,
} from '@score/contract'
import { z } from 'zod'
import { HttpError } from '../errors.ts'
import type { CodeFolderId } from './events.ts'

// The rows of `code_commands`. Which state may follow which is the table's own to refuse (U4-1b).

const Row = z.object({
  id: z.string(),
  folder: z.string(),
  ref: FolderRefSchema,
  command: z.string(),
  ask_id: z.string().nullable(),
  state: CodeCommandStateSchema,
  exit_code: z.int().nullable(),
  note: z.string().nullable(),
  created_at: z.string(),
  ended_at: z.string().nullable(),
  cut: z.int(),
  output: z.string(),
})
export type CommandRow = z.infer<typeof Row>

/** The person's own lines, not what Git was asked in the box. */
const TERMINAL = "kind = 'terminal'"
export const LIST_MAX = 50

export const readCommand = (
  sqlite: DatabaseSync,
  key: string,
  id: string,
): CommandRow | undefined => {
  const row = sqlite
    .prepare(`SELECT * FROM code_commands WHERE id = ? AND folder = ? AND ${TERMINAL}`)
    .get(id, key)
  return row && Row.parse(row)
}
export const commandOfAsk = (sqlite: DatabaseSync, askId: string): CommandRow | undefined => {
  const row = sqlite.prepare('SELECT * FROM code_commands WHERE ask_id = ?').get(askId)
  return row && Row.parse(row)
}
/** The last ones, the oldest first. */
export const lastCommands = (sqlite: DatabaseSync, key: string): CommandRow[] =>
  sqlite
    .prepare(
      `SELECT * FROM code_commands WHERE folder = ? AND ${TERMINAL} ORDER BY created_at DESC, rowid DESC LIMIT ?`,
    )
    .all(key, LIST_MAX)
    .map((row) => Row.parse(row))
    .reverse()

/** `ref`: the one the page has open, which can be another one of the same folder. */
export const shownCommand = (row: CommandRow, ref: FolderRef): CodeCommand =>
  CodeCommandSchema.parse({
    ...{ id: row.id, folder: ref, command: row.command, state: row.state, code: row.exit_code },
    ...{ output: row.output, cut: row.cut === 1, note: row.note, askId: row.ask_id },
    ...{ at: row.created_at, endedAt: row.ended_at },
  })

export function insertCommand(
  sqlite: DatabaseSync,
  { ref, key }: CodeFolderId,
  row: { id: string; line: string; at: string } & (
    { state: 'running' } | { state: 'asking'; askId: string } | { state: 'refused'; note: string }
  ),
): void {
  const { id, line, at, state } = row
  sqlite
    .prepare(
      `INSERT INTO code_commands (id, folder, ref, kind, command, ask_id, state, note, created_at, started_at, ended_at)
       VALUES (?, ?, ?, 'terminal', ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      ...[id, key, ref, line, state === 'asking' ? row.askId : null, state],
      ...[state === 'refused' ? row.note : null, at],
      ...[state === 'running' ? at : null, state === 'refused' ? at : null],
    )
}

/**
 * One command of a person at a time in a folder. One that is over but whose box isn't known to be gone may still change the
 * files, so it counts. What agents run and what Git does in the box are not waited for.
 */
export function assertNoneRuns(sqlite: DatabaseSync, key: string): void {
  const refuse = (message: string) => new HttpError(409, 'conflict', message)
  if (
    sqlite
      .prepare(`SELECT 1 FROM code_commands WHERE folder = ? AND state = 'running' AND ${TERMINAL}`)
      .get(key)
  )
    throw refuse(
      'Another command is still running in this folder. Wait for it or stop it, then try again.',
    )
  if (
    sqlite
      .prepare(
        `SELECT 1 FROM score_sandboxes s JOIN code_commands c ON c.id = s.code_command_id
         WHERE s.gone_at IS NULL AND c.folder = ? AND c.${TERMINAL}`,
      )
      .get(key)
  )
    throw refuse('Score is still ending the last command in this folder. Try again in a moment.')
}

export function startAsked(sqlite: DatabaseSync, id: string, at: string): void {
  sqlite
    .prepare("UPDATE code_commands SET state = 'running', started_at = ? WHERE id = ?")
    .run(at, id)
}

/** The command that waited for this ask will never run. Its id, when there was one. */
export function refuseAsked(
  sqlite: DatabaseSync,
  askId: string,
  note: string,
  at: string,
): string | null {
  const row = sqlite
    .prepare(
      `UPDATE code_commands SET state = 'refused', note = ?, ended_at = ?
       WHERE ask_id = ? AND state = 'asking' RETURNING id`,
    )
    .get(note, at, askId)
  return row ? String(row['id']) : null
}

export interface CommandEnd {
  state: 'ended' | 'lost'
  code: number | null
  note: string | null
  cut: boolean
  /** Added to what is stored. Null: all of it goes, for it wasn't the command's. */
  output: string | null
  at: string
}
/** False: it was over already. */
export const endCommand = (sqlite: DatabaseSync, id: string, end: CommandEnd): boolean =>
  sqlite
    .prepare(
      `UPDATE code_commands SET state = ?, exit_code = ?, note = ?, cut = ?, ended_at = ?,
         output = CASE WHEN ? THEN output || ? ELSE '' END
       WHERE id = ? AND state = 'running'`,
    )
    .run(
      ...[end.state, end.code, end.note, Number(end.cut), end.at],
      ...[Number(end.output !== null), end.output ?? '', id],
    ).changes === 1

export function addOutput(sqlite: DatabaseSync, id: string, text: string, cut: boolean): void {
  sqlite
    .prepare(
      "UPDATE code_commands SET output = output || ?, cut = ? WHERE id = ? AND state = 'running'",
    )
    .run(text, Number(cut), id)
}

export const noteRunning = (sqlite: DatabaseSync, id: string, note: string): boolean =>
  sqlite
    .prepare("UPDATE code_commands SET note = ? WHERE id = ? AND state = 'running'")
    .run(note, id).changes === 1

/** Of a server that stopped: also what Git did in the box. */
export const loseRunning = (
  sqlite: DatabaseSync,
  note: string,
  at: string,
): ({ id: string } & CodeFolderId)[] =>
  z.array(z.object({ id: z.string(), key: z.string(), ref: FolderRefSchema })).parse(
    sqlite
      .prepare(
        `UPDATE code_commands SET state = 'lost', note = ?, ended_at = ? WHERE state = 'running'
           RETURNING id, folder AS key, ref`,
      )
      .all(note, at),
  )
