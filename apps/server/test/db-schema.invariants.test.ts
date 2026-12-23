import { mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { migrate, openDatabase, type ScoreDb } from '../src/db/index.ts'

const migrationDir = fileURLToPath(new URL('../migrations/', import.meta.url))
let dir = ''
let db: ScoreDb

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'score-schema-'))
  db = openDatabase(join(dir, 'score.db'))
  migrate(db, migrationDir)
})
afterAll(() => {
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

interface TableRow {
  name: string
  type: string
  strict: number
}
const tables = () =>
  (
    db.sqlite
      .prepare("SELECT name, type, strict FROM pragma_table_list WHERE schema = 'main'")
      .all() as unknown as TableRow[]
  ).filter((table) => !table.name.startsWith('sqlite_'))
const realTables = () => tables().filter((table) => table.type === 'table')

test('migration files are numbered 0001.. without gaps or duplicates, in kebab-case', () => {
  const files = readdirSync(migrationDir)
    .filter((name) => name.endsWith('.sql'))
    .sort()
  files.forEach((file, index) => {
    expect(file).toMatch(/^\d{4}_[a-z0-9]+(?:_[a-z0-9]+)*\.sql$/)
    expect(Number(file.slice(0, 4))).toBe(index + 1)
  })
})

test('the database opens with foreign keys enforced, WAL on, and a clean foreign key check after every migration', () => {
  expect(db.sqlite.prepare('PRAGMA foreign_keys').get()).toEqual({ foreign_keys: 1 })
  expect(db.sqlite.prepare('PRAGMA journal_mode').get()).toEqual({ journal_mode: 'wal' })
  expect(db.sqlite.prepare('PRAGMA foreign_key_check').all()).toEqual([])
})

// OPEN (migrations are the lead's): these tables were created without STRICT. The list is exact, so a new loose table
// fails here, and a table made STRICT by a later migration has to leave the list.
const LOOSE_TABLES = [
  'approval_signals',
  'bot_takeovers',
  'chat_efforts',
  'chat_models',
  'coding_journal_checkpoint',
  'coding_launches',
  'coding_pending_terminals',
  'coding_process_members',
  'coding_quota',
  'coding_releases',
  'model_visibility',
  'orc_checks',
  'orc_quota_holds',
  'orc_votes',
  'passkeys',
  'recipe_schedules',
  'remote_sessions',
  'review_comments',
  'room_queue',
  'routine_outputs_posted',
  'routine_targets',
  'session_cost_snapshots',
  'subagent_agents',
  'subagent_sessions',
  'subagents',
  'workspace_agents',
  'workspaces',
]

test('every ordinary table is STRICT, except the listed older ones (no silent type coercion)', () => {
  const loose = realTables()
    .filter((table) => table.strict !== 1)
    .map((table) => table.name)
  expect(realTables().length).toBeGreaterThan(50)
  expect(loose.toSorted()).toEqual(LOOSE_TABLES)
})

test('the tables of Score’s own tools are there, and STRICT', () => {
  const strict = realTables()
    .filter((table) => table.strict === 1)
    .map((table) => table.name)
  for (const name of [
    'approvals',
    'score_grants',
    'score_tool_runs',
    'score_sandboxes',
    'score_desks',
    'mcp_servers',
    'mcp_server_tools',
    'mcp_server_agents',
    'score_memory',
    'score_skills',
    'score_skill_files',
    'score_skill_agents',
  ])
    expect(strict).toContain(name)
})

test('the tables of Score’s own tasks and repeating jobs are there, and STRICT', () => {
  const strict = realTables()
    .filter((table) => table.strict === 1)
    .map((table) => table.name)
  for (const name of [
    'score_repeating',
    'score_fires',
    'score_tasks',
    'score_task_links',
    'score_task_activity',
  ])
    expect(strict).toContain(name)
})

// OPEN: knowledge_links (migration 0030) is a plain STRICT list of links with no key.
test('every ordinary table has a primary key, except knowledge_links', () => {
  const without = realTables()
    .filter((table) => {
      const columns = db.sqlite.prepare(`PRAGMA table_info("${table.name}")`).all() as {
        pk: number
      }[]
      return !columns.some((column) => column.pk > 0)
    })
    .map((table) => table.name)
  expect(without).toEqual(['knowledge_links'])
})

// OPEN: these *_at columns hold epoch milliseconds as INTEGER (sessions, passkeys, leases, attempts). Exact list.
const INTEGER_CLOCKS = [
  'approval_deliveries.next_attempt_at:INTEGER',
  'approval_delivery_leases.issued_at:INTEGER',
  'coding_launches.deadline_at:INTEGER',
  'kanban_attempts.ended_at:INTEGER',
  'kanban_attempts.started_at:INTEGER',
  'mcp_access.listed_at:INTEGER',
  'mcp_access.token_created_at:INTEGER',
  'passkeys.created_at:INTEGER',
  'passkeys.flagged_at:INTEGER',
  'passkeys.last_used_at:INTEGER',
  'producers.token_expires_at:INTEGER',
  'remote_sessions.created_at:INTEGER',
  'remote_sessions.expires_at:INTEGER',
  'remote_sessions.last_seen_at:INTEGER',
  'session_cost_snapshots.observed_at:INTEGER',
  'sessions.expires_at:INTEGER',
]

test('every column named *_at is TEXT (ISO timestamps), apart from the listed integer clocks', () => {
  const wrong: string[] = []
  for (const table of realTables()) {
    const columns = db.sqlite.prepare(`PRAGMA table_info("${table.name}")`).all() as {
      name: string
      type: string
    }[]
    for (const column of columns) {
      if (column.name.endsWith('_at') && column.type !== 'TEXT')
        wrong.push(`${table.name}.${column.name}:${column.type}`)
    }
  }
  expect(wrong.toSorted()).toEqual(INTEGER_CLOCKS)
})

test('every event row has a NOT NULL seq, ts, type and data, and seq never repeats after a delete (AUTOINCREMENT)', () => {
  const columns = db.sqlite.prepare('PRAGMA table_info(events)').all() as {
    name: string
    notnull: number
    pk: number
  }[]
  for (const column of columns.filter((c) => c.name !== 'seq'))
    expect(column.notnull, column.name).toBe(1)
  const insert = db.sqlite.prepare(
    "INSERT INTO events (ts, type, data) VALUES ('2026-01-01T00:00:00.000Z', 't', '{}')",
  )
  const first = Number(insert.run().lastInsertRowid)
  db.sqlite.prepare('DELETE FROM events WHERE seq = ?').run(first)
  const second = Number(insert.run().lastInsertRowid)
  expect(second).toBeGreaterThan(first)
  db.sqlite.exec('DELETE FROM events')
})
