import type { DatabaseSync } from 'node:sqlite'
import { insertRow, type Row } from './db-helpers.ts'

// The chat of decision 279 as rows: a mark by ListAgents, and in a later turn a file that the chat marked itself.

/** Minutes after the chat's first turn began. */
export const at = (minutes: number, ms = 0) =>
  new Date(Date.UTC(2026, 11, 31, 1, 0, 0, ms) + minutes * 60_000).toISOString()
export const MARK = 3
export const SECOND = 600
export const END = 620
export const HERE = '/p/app'

export function chatsOf(sqlite: DatabaseSync) {
  const add = (table: string, row: Row) => insertRow(sqlite, table, row)
  const room = (id: string) => {
    add('rooms', {
      id: `r-${id}`,
      name: id,
      kind: 'room',
      members: '[]',
      created_at: at(0),
      updated_at: at(0),
    })
    add('jobs', {
      id,
      room_id: `r-${id}`,
      title: id,
      session_scheme: 'job',
      source: null,
      created_at: at(0),
      updated_at: at(0),
    })
    message(id, `m-${id}`, '[]')
  }
  const message = (job: string, id: string, parts: string, more: Row = {}) =>
    add('messages', {
      id,
      room_id: `r-${job}`,
      job_id: job,
      author_kind: 'you',
      to: '[]',
      parts,
      refs: '[]',
      streaming: 0,
      created_at: at(0),
      updated_at: at(0),
      ...more,
    })
  const run = (id: string, runtime: string, from: number, to: number | null, more: Row = {}) =>
    add('runs', {
      id,
      profile: 'a',
      origin: 'score',
      score_turn_id: `t-${id}`,
      status: to === null ? 'running' : 'completed',
      started_at: at(from),
      ended_at: to === null ? null : at(to),
      updated_at: at(from),
      runtime,
      ...more,
    })
  /** A turn with its reply. */
  const turn = (
    job: string,
    n: number,
    from: number,
    to: number | null,
    more: { runtime?: string; folder?: string; row?: Row; run?: Row } = {},
  ) => {
    const id = `${job}-${n}`
    run(id, more.runtime ?? 'claude-code', from, to, more.run)
    message(job, `a-${id}`, '[{"kind":"text","text":"x"}]', {
      author_kind: 'agent',
      author_agent_id: 'a',
      created_at: at(from),
    })
    add('message_runs', {
      message_id: `a-${id}`,
      turn_id: `t-${id}`,
      parent_message_id: `m-${job}`,
      room_id: `r-${job}`,
      agent_id: 'a',
      chain_id: `m-${job}`,
      hop: 0,
      input: '',
      agents: '[]',
      state: to === null ? 'active' : 'completed',
      created_at: at(from),
      job_id: job,
      run_id: id,
      work_copy: more.folder ?? null,
      ...more.row,
    })
    if (more.folder)
      sqlite
        .prepare('INSERT OR IGNORE INTO program_folders (job_id, folder) VALUES (?, ?)')
        .run(job, more.folder)
    return id
  }
  let seq = 100
  const step = (run_id: string, tool: string, time: string, preview: string | null = null) =>
    add('tool_calls', { run_id, seq: (seq += 1), tool, preview, status: 'ok', started_at: time })
  /** The first one counts, as in the database itself. */
  const mark = (job: string, source: string, time: string) =>
    sqlite
      .prepare(
        "INSERT INTO outside_words (kind, id, source, at) VALUES ('job', ?, ?, ?) ON CONFLICT DO UPDATE SET at = min(at, excluded.at)",
      )
      .run(job, source, time)
  const file = (path: string, time: string, more: Row = {}) =>
    add('outside_files', {
      folder: HERE,
      path,
      source: 'strangers',
      at: time,
      how: 'changed',
      mark: '1:1',
      ...more,
    })
  /** What stands in the owner's Score, by the names of tools, times and counts. */
  const wrong = (id: string, folder = HERE) => {
    room(id)
    const first = turn(id, 1, 0, 30, { folder })
    step(first, 'WebFetch', at(1))
    step(first, 'ListAgents', at(MARK))
    mark(id, 'web', at(1))
    mark(id, 'strangers', at(MARK, 1))
    const second = turn(id, 2, SECOND, END, { folder })
    step(second, 'Bash', at(SECOND + 1), 'git status')
    for (const from of [folder, '/elsewhere']) add('outside_folders', { job_id: id, folder: from })
    file(`${id}.ts`, at(SECOND, 500), { folder })
    file(`${id}.ts`, at(SECOND, 500), { folder, source: 'web' })
  }
  return { add, room, message, run, turn, step, mark, file, wrong }
}
export type Chats = ReturnType<typeof chatsOf>

/** All that the migration may change. */
export const marksOf = (sqlite: DatabaseSync) => ({
  words: sqlite
    .prepare('SELECT kind, id, source, at FROM outside_words ORDER BY kind, id, source')
    .all(),
  files: sqlite.prepare('SELECT * FROM outside_files ORDER BY folder, path, source').all(),
  windows: sqlite
    .prepare('SELECT * FROM outside_windows ORDER BY folder, path, job_id, source')
    .all(),
  folders: sqlite.prepare('SELECT * FROM outside_folders ORDER BY job_id, folder').all(),
})
export const strangersIn = (sqlite: DatabaseSync, kind: 'job' | 'file'): string[] =>
  sqlite
    .prepare(
      kind === 'job'
        ? "SELECT id FROM outside_words WHERE kind = 'job' AND source = 'strangers' ORDER BY id"
        : "SELECT path AS id FROM outside_files WHERE source = 'strangers' ORDER BY folder, path",
    )
    .all()
    .map(({ id }) => String(id)) // prettier-ignore
