import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { ApprovalSchema } from '@score/contract'
import { migrate, openDatabase, type ScoreDb } from '../src/db/index.ts'
import { insertRow, takesRow, type Row } from './db-helpers.ts'

// Each case is one named constraint of the migrated schema: the statement a buggy writer would send is refused by
// SQLite itself, whatever the application code does. The matching code-level assumption is named in the title.
const migrationDir = fileURLToPath(new URL('../migrations/', import.meta.url)).toString()
let dir = ''
let db: ScoreDb
const T = '2026-01-01T00:00:00.000Z'

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'score-constraints-'))
  db = openDatabase(join(dir, 'score.db'))
  migrate(db, migrationDir)
  db.sqlite
    .prepare(
      "INSERT INTO rooms (id, name, kind, lead_agent_id, members, created_at, updated_at) VALUES ('r1', 'one', 'room', 'lead', '[]', ?, ?)",
    )
    .run(T, T)
})
afterAll(() => {
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

const refused = (sql: string, ...args: (string | number | null)[]) =>
  expect(() => db.sqlite.prepare(sql).run(...args)).toThrow(
    /constraint|CHECK|FOREIGN|UNIQUE|NOT NULL|datatype/i,
  )

const message = (
  kind: string,
  agent: string | null,
  streaming = 0,
  version = 1,
  room = 'r1',
  id = `m-${Math.random()}`,
) =>
  [
    "INSERT INTO messages (id, room_id, author_kind, author_agent_id, \"to\", parts, refs, streaming, created_at, updated_at, version) VALUES (?, ?, ?, ?, '[]', '[]', '[]', ?, ?, ?, ?)",
    id,
    room,
    kind,
    agent,
    streaming,
    T,
    T,
    version,
  ] as const

test('a message is written by you (no agent id) or by an agent (with one): the author pair is never mixed', () => {
  const ok = message('you', null)
  db.sqlite.prepare(ok[0]).run(...ok.slice(1))
  for (const [kind, agent] of [
    ['you', 'builder'],
    ['agent', null],
    ['robot', null],
  ] as const) {
    const bad = message(kind, agent)
    refused(bad[0], ...bad.slice(1))
  }
})

test('a message needs an existing room, streaming of 0 or 1, and a positive version', () => {
  for (const bad of [
    message('you', null, 0, 1, 'missing-room'),
    message('you', null, 2),
    message('you', null, 0, 0),
  ]) {
    refused(bad[0], ...bad.slice(1))
  }
})

test('a message id is unique', () => {
  const first = message('you', null, 0, 1, 'r1', 'dup')
  db.sqlite.prepare(first[0]).run(...first.slice(1))
  refused(first[0], ...first.slice(1))
})

test('a room has a unique name, a kind of room or direct, a positive version, JSON members, and one direct room per agent', () => {
  const insert =
    'INSERT INTO rooms (id, name, kind, lead_agent_id, members, created_at, updated_at, version) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
  refused(insert, 'r2', 'one', 'room', null, '[]', T, T, 1)
  refused(insert, 'r2', 'two', 'channel', null, '[]', T, T, 1)
  refused(insert, 'r2', 'two', 'room', null, '[]', T, T, 0)
  refused(insert, 'r2', 'two', 'room', null, 'not json', T, T, 1)
  db.sqlite.prepare(insert).run('d1', 'direct-1', 'direct', 'builder', '["builder"]', T, T, 1)
  refused(insert, 'd2', 'direct-2', 'direct', 'builder', '["builder"]', T, T, 1)
})

test('a command intent has one of five states and a unique idempotency key', () => {
  const insert =
    "INSERT INTO command_intents (id, kind, idempotency_key, payload, state, created_at, updated_at) VALUES (?, 'k', ?, '{}', ?, ?, ?)"
  db.sqlite.prepare(insert).run('c1', 'key-1', 'pending', T, T)
  refused(insert, 'c2', 'key-1', 'pending', T, T)
  refused(insert, 'c3', 'key-3', 'done', T, T)
  for (const state of ['sent', 'accepted', 'failed', 'unknown'])
    db.sqlite.prepare(insert).run(`s-${state}`, `k-${state}`, state, T, T)
})

test('an approval comes from one of four origins and shows one of two stages', () => {
  const columns = (
    db.sqlite.prepare('PRAGMA table_info(approvals)').all() as {
      name: string
      notnull: number
      dflt_value: unknown
    }[]
  )
    .filter((column) => column.notnull === 1 && column.dflt_value === null)
    .map((column) => column.name)
  const values: Record<string, string> = Object.fromEntries(columns.map((name) => [name, 'x']))
  const insert = (patch: Record<string, string>) => {
    const row = { ...values, ...patch }
    return db.sqlite
      .prepare(
        `INSERT INTO approvals (${Object.keys(row).join(',')}) VALUES (${Object.keys(row)
          .map(() => '?')
          .join(',')})`,
      )
      .run(...Object.values(row))
  }
  const good = {
    id: 'a1',
    origin: 'gateway',
    stage: 'human',
    target_kind: 'none',
    phase: 'human_pending',
    status: 'pending',
    created_at: T,
    updated_at: T,
  }
  expect(() => insert(good)).not.toThrow()
  expect(() => insert({ ...good, id: 'a2', origin: 'cron' })).toThrow(/CHECK/)
  expect(() => insert({ ...good, id: 'a3', stage: 'robot' })).toThrow(/CHECK/)
  expect(() => insert({ ...good, id: 'a4', target_kind: 'other' })).toThrow(/CHECK/)
  expect(() => insert({ ...good, id: 'a5', phase: 'half' })).toThrow(/CHECK/)
  expect(() => insert({ ...good, id: 'a6', status: 'maybe' })).toThrow(/CHECK/)
  // The fourth origin: a Score agent's own tool, with all it needs (`db-score-approvals.test.ts` has every pair).
  const own = {
    ...good,
    id: 'a7',
    origin: 'score-agent',
    target_kind: 'score_tool',
    run_id: 'run',
    request_id: 'run:1:1',
    command_digest: 'x',
    expires_at: T,
    place: '{"kind":"docker","network":false,"folder":"/work/example"}',
    grant_text: 'This command',
  }
  expect(() => insert(own)).not.toThrow()
  expect(() => insert({ ...own, id: 'a8', request_id: 'run:1:2', target_kind: 'none' })).toThrow(
    /CHECK/,
  )
})

test('Score’s own work: no turned-on job without a next time, no running task without its work, one row per due time', () => {
  const job = `INSERT INTO score_repeating (id, agent_id, title, prompt, schedule, timezone, enabled, anchor_at, next_run_at,
    created_at, updated_at) VALUES (?, 'builder', 'Sum up', 'Sum up.', 'every 2h', 'UTC', 1, ?, ?, ?, ?)`
  refused(job, 'rj_1', T, null, T, T)
  db.sqlite.prepare(job).run('rj_1', T, T, T, T)
  const fire =
    "INSERT INTO score_fires (repeating_id, due_at, outcome, noted_at) VALUES ('rj_1', ?, ?, ?)"
  db.sqlite.prepare(fire).run(T, 'started', T)
  refused(fire, T, 'missed', T)
  const task = `INSERT INTO score_tasks (id, n, title, status, assignee, job_id, message_id, wanted, created_by, origin,
    origin_key, created_at, updated_at) VALUES (?, ?, 'Write', ?, ?, ?, ?, ?, 'you', 'person', 'key', ?, ?)`
  refused(task, 'st_1', 1, 'running', 'builder', null, null, 1, T, T)
  refused(task, 'st_1', 1, 'ready', 'builder', null, null, 0, T, T)
  db.sqlite.prepare(task).run('st_1', 1, 'running', 'builder', 'job', 'message', 1, T, T)
  refused(task, 'st_2', 2, 'todo', null, null, null, 0, T, T)
})

test('the approval statuses, origins and phases the database accepts are exactly those the contract can send', () => {
  const sql = (
    db.sqlite.prepare("SELECT sql FROM sqlite_master WHERE name = 'approvals'").get() as {
      sql: string
    }
  ).sql
  const inDb = (column: string) =>
    new RegExp(`${column} TEXT NOT NULL CHECK \\(${column} IN \\(([^)]*)\\)\\)`)
      .exec(sql)![1]!
      .split(',')
      .map((item) => item.trim().replaceAll("'", ''))
      .toSorted()
  expect(inDb('status')).toEqual([...ApprovalSchema.shape.status.options].toSorted())
  expect(inDb('origin')).toEqual([...ApprovalSchema.shape.origin.options].toSorted())
  expect(inDb('phase')).toEqual([...ApprovalSchema.shape.phase.options].toSorted())
})

test('a note and a skill hold one good value for each of their checks: every other one is refused', () => {
  const good: Record<string, Row> = {
    score_memory: {
      id: 'm-0123456789ab',
      agent_id: 'builder',
      text: 'x',
      written_by: 'agent',
      run_id: 'run',
      created_at: T,
    },
    score_skills: {
      name: 'notes',
      description: 'x',
      digest: 'a'.repeat(64),
      created_at: T,
      updated_at: T,
    },
    score_skill_files: { skill: 'notes', path: 'SKILL.md', text: 'é'.repeat(131_072) },
    score_skill_agents: { skill: 'notes', agent_id: 'builder', created_at: T },
  }
  const bad: [string, Row][] = [
    ...['x-0123456789ab', 'm-0123456789AB', 'm-0123456789a', 'm-0123456789ab\0'].map(
      (id): [string, Row] => ['score_memory', { id }],
    ),
    ['score_memory', { agent_id: '' }],
    ['score_memory', { text: '' }],
    ['score_memory', { text: 'x'.repeat(2001) }],
    ['score_memory', { written_by: 'team' }],
    ['score_memory', { run_id: null }],
    ['score_memory', { written_by: 'person' }],
    ['score_memory', { created_at: 'yesterday' }],
    ['score_memory', { created_at: '2026-01-01T24:00:00.000Z' }],
    ...['', 'a'.repeat(65), 'Notes', '-notes', 'a b', 'notes\0'].map((name): [string, Row] => [
      'score_skills',
      { name },
    ]),
    ['score_skills', { description: '' }],
    ['score_skills', { description: 'x'.repeat(501) }],
    ['score_skills', { digest: 'a'.repeat(63) }],
    ['score_skills', { digest: 'G'.repeat(64) }],
    ['score_skills', { digest: `${'a'.repeat(64)}\0` }],
    ['score_skills', { updated_at: 'yesterday' }],
    ['score_skills', { updated_at: '2026-01-01T24:00:00.000Z' }],
    ['score_skill_files', { path: '' }],
    ['score_skill_files', { path: 'x'.repeat(201) }],
    ['score_skill_files', { text: `${'é'.repeat(131_072)}x` }],
    ['score_skill_files', { skill: 'missing' }],
    ['score_skill_agents', { agent_id: '' }],
    ['score_skill_agents', { skill: 'missing' }],
  ]
  db.sqlite.exec('BEGIN')
  try {
    const parent = 'score_skills'
    expect(takesRow(db.sqlite, parent, good[parent]!)).toBe(true)
    // Before the good one is there, so that no refusal is only for its name.
    for (const [table, change] of bad.filter(([name]) => name === parent))
      expect(
        takesRow(db.sqlite, table, { ...good[table], ...change }),
        JSON.stringify(change),
      ).toBe(false)
    insertRow(db.sqlite, parent, good[parent]!)
    for (const [table, row] of Object.entries(good))
      if (table !== parent) expect(takesRow(db.sqlite, table, row), table).toBe(true)
    for (const [table, change] of bad.filter(([name]) => name !== parent))
      expect(
        takesRow(db.sqlite, table, { ...good[table], ...change }),
        `${table} ${JSON.stringify(change).slice(0, 80)}`,
      ).toBe(false)
  } finally {
    db.sqlite.exec('ROLLBACK')
  }
})
