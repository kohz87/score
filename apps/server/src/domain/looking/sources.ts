import type { SuggestionSource } from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import type { LookRead } from '../../runtimes/score/looking/run.ts'
import { canonicalJson, sha256 } from '../../runtimes/score/tools/digest.ts'
import { mcpServerRow } from '../mcp-servers/store.ts'
import { chatName } from '../plain-names.ts'
import { givenLink, mailLink } from './links.ts'
import { changed, names, pieceOf, type Pieces } from './pieces.ts'

// Where a suggestion comes from. The model only names it: that it was read in this very turn, what it is called, where it opens
// and whether it changed are looked up here. What can't be found that way is no source, and then there is no suggestion.

export const NamedSourceSchema = z.object({
  kind: z.enum(['task', 'note', 'file', 'room', 'board', 'app', 'connector']),
  id: z.string().trim().min(1).max(1024),
  /** Of a connector: its id. */
  server: z.string().max(200).nullish(),
  /** Of a connector: the address it gave for this very thing. */
  link: z.string().max(2000).nullish(),
})
export type NamedSource = z.infer<typeof NamedSourceSchema>

export interface FoundSource extends SuggestionSource {
  /** The same thing has the same key. */
  key: string
  id: string
  pieces: Pieces
}

type Row = Record<string, unknown> | undefined
const NOW: Readonly<Record<'task' | 'note' | 'room' | 'board' | 'app', string>> = {
  task: `SELECT title AS label, revision AS version, room_id AS room FROM score_tasks WHERE id = ? AND status != 'archived'`,
  note: 'SELECT path AS label, hash AS version FROM knowledge_notes WHERE path = ?',
  room: `SELECT id AS room, (SELECT id FROM messages m WHERE m.room_id = rooms.id AND m.deleted_at IS NULL
           ORDER BY created_at DESC, rowid DESC LIMIT 1) AS version FROM rooms WHERE id = ? AND archived = 0`,
  board: 'SELECT name AS label, seq AS version FROM boards WHERE id = ? AND deleted_at IS NULL',
  app: `SELECT name AS label, current_version || ':' || COALESCE(data_at, '') AS version FROM apps WHERE id = ? AND deleted_at IS NULL`,
}
const inScore = (sqlite: DatabaseSync, kind: keyof typeof NOW, id: string): Row =>
  sqlite.prepare(NOW[kind]).get(id)

const piecesOf = (row: NonNullable<Row>): Pieces => ({ now: sha256(String(row['version'])) })

const opened = (path: string, id: string) => `/b/${path}${encodeURIComponent(id)}`
function linkOf(kind: keyof typeof NOW, id: string, row: NonNullable<Row>): string {
  switch (kind) {
    case 'task':
      return row['room'] ? opened('?room=', String(row['room'])).replace('/b/', '/b') : '/b/tasks'
    case 'room':
      return opened('?room=', id).replace('/b/', '/b')
    case 'note':
      return opened('knowledge?note=', id)
    case 'board':
      return opened('boards/', id)
    case 'app':
      return opened('apps/', id)
  }
}

/** Which of Score's own tools shows this kind of thing. */
const SHOWN_BY: Readonly<Record<keyof typeof NOW, readonly string[]>> = {
  task: ['tasks.list'],
  note: ['knowledge.read', 'knowledge.search'],
  room: ['rooms.list'],
  board: ['boards.list', 'boards.read'],
  app: ['apps.list', 'apps.read'],
}

/** `given`: tasks that Score told about itself, before the first call, and their versions then. */
export function findSource(
  sqlite: DatabaseSync,
  source: NamedSource,
  reads: readonly LookRead[],
  given: ReadonlyMap<string, string>,
): FoundSource | null {
  const { kind, id } = source
  const good = reads.filter(({ ok }) => ok)
  if (kind === 'connector') {
    const mine = good.filter(
      ({ checked }) => checked.tool === 'mcp' && checked.serverId === source.server,
    )
    const pieces = Object.fromEntries(
      mine.flatMap(({ checked, text }) => {
        const piece = id.length < 4 ? null : pieceOf(text, id)
        if (piece === null || checked.tool !== 'mcp') return []
        // What was asked for says which answers can be compared: a search for today isn't one for tomorrow.
        return [[`${checked.name} ${sha256(canonicalJson(checked.args))}`, piece]]
      }),
    )
    if (!source.server || Object.keys(pieces).length === 0) return null
    const server = mcpServerRow(sqlite, source.server)
    if (!server) return null
    const link =
      givenLink(
        server.url,
        source.link,
        id,
        mine.map(({ text }) => text),
      ) ?? mailLink(server.url, id)
    return { kind, id, label: server.label, link, key: `mcp:${source.server}:${id}`, pieces }
  }
  if (kind === 'file') {
    const pieces = Object.fromEntries(
      good.flatMap(({ checked, text }): [string, string][] => {
        if (checked.tool === 'read_file' && checked.path === id)
          return [[`read ${checked.offset} ${checked.limit}`, sha256(text)]]
        if (checked.tool !== 'search_files') return []
        const lines = text.split('\n').filter((line) => line.startsWith(`${id}:`))
        return lines.length
          ? [[`search ${sha256(canonicalJson(checked))}`, sha256(lines.join('\n'))]]
          : []
      }),
    )
    return Object.keys(pieces).length === 0
      ? null
      : { kind, id, label: id, link: null, key: `file:${id}`, pieces }
  }
  const told =
    (kind === 'task' && given.has(id)) ||
    good.some(
      ({ checked, text }) =>
        checked.tool === 'own' && SHOWN_BY[kind].includes(checked.name) && names(text, id),
    )
  const row = told ? inScore(sqlite, kind, id) : undefined
  // It changed under the reader's eyes: what is suggested may not hold any more.
  if (!row || (kind === 'task' && (given.get(id) ?? String(row['version'])) !== String(row['version']))) return null // prettier-ignore
  return {
    ...{ kind, id, key: `${kind}:${id}`, link: linkOf(kind, id, row) },
    label: kind === 'room' ? chatName(sqlite, id) : String(row['label']),
    pieces: piecesOf(row),
  }
}

/**
 * How what a suggestion was about stands now. `changed`: it isn't as it was when it was read. Files and connectors aren't asked:
 * that takes a turn.
 */
export function sourceNow(
  sqlite: DatabaseSync,
  { kind, key, pieces }: Pick<FoundSource, 'kind' | 'key' | 'pieces'>,
): 'same' | 'changed' | 'gone' {
  if (kind === 'file') return 'same'
  const rest = key.slice(key.indexOf(':') + 1)
  if (kind !== 'connector') {
    const row = inScore(sqlite, kind, rest)
    return row ? (changed(pieces, piecesOf(row)) ? 'changed' : 'same') : 'gone'
  }
  const row = sqlite
    .prepare(
      "SELECT 1 FROM mcp_servers WHERE removed_at IS NULL AND substr(?, 1, length(id) + 1) = id || ':'",
    )
    .get(rest)
  return row === undefined ? 'gone' : 'same'
}
