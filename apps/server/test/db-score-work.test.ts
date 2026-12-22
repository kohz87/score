import {
  CreateRepeatingJobSchema,
  RepeatingFireSchema,
  TaskCreateRequestSchema,
} from '@score/contract'
import fc from 'fast-check'
import type { DatabaseSync } from 'node:sqlite'
import { beforeEach, expect, test } from 'vitest'
import { join } from 'node:path'
import { migrate, openDatabase } from '../src/db/index.ts'
import {
  chainTo,
  connections,
  dir,
  insertRow,
  migrationDir,
  open,
  takesRow,
  type Row,
} from './db-helpers.ts'
import { NOW, storeAgent, storeRun } from './engines/engines-helpers.ts'

// RT.R5-1: the migration of Score's own repeating jobs and tasks, on an empty and a used database, and what its tables
// refuse.

const TABLES = [
  'score_fires',
  'score_repeating',
  'score_task_activity',
  'score_task_links',
  'score_tasks',
]

let sqlite: DatabaseSync
const insert = (table: string, row: Row) => insertRow(sqlite, table, row)
const takes = (table: string, row: Row) => takesRow(sqlite, table, row)
const room = (id: string): Row => ({
  id,
  name: id,
  kind: 'room',
  members: '["builder"]',
  created_at: NOW,
  updated_at: NOW,
})
const repeating = (change: Row = {}): Row => ({
  id: 'rj_1',
  agent_id: 'builder',
  title: 'Morning summary',
  prompt: 'Sum up yesterday.',
  schedule: '0 9 * * 1',
  timezone: 'UTC',
  enabled: 1,
  anchor_at: NOW,
  next_run_at: NOW,
  created_at: NOW,
  updated_at: NOW,
  ...change,
})
const fire = (change: Row = {}): Row => ({
  repeating_id: 'rj_1',
  due_at: NOW,
  outcome: 'started',
  noted_at: NOW,
  ...change,
})
const task = (change: Row = {}): Row => ({
  id: 'st_1',
  n: 1,
  title: 'Write the changelog',
  status: 'todo',
  created_by: 'you',
  origin: 'person',
  created_at: NOW,
  updated_at: NOW,
  ...change,
})

beforeEach(() => {
  const db = open()
  migrate(db, migrationDir)
  sqlite = db.sqlite
})

const schemaRows = (of: DatabaseSync) =>
  of
    .prepare("SELECT name, tbl_name, sql FROM sqlite_schema WHERE name != 'sqlite_sequence'")
    .all() as { name: string; tbl_name: string; sql: string | null }[]

test('the migration only adds its tables: a used database keeps every row and every other table', () => {
  const db = openDatabase(join(dir, 'used', 'score.db'))
  connections.push(db)
  migrate(db, chainTo('score_tasks_and_repeating', 'before'))
  insertRow(db.sqlite, 'rooms', room('room'))
  insertRow(db.sqlite, 'jobs', {
    id: 'job',
    room_id: 'room',
    title: 'Job',
    session_scheme: 'job',
    created_at: NOW,
    updated_at: NOW,
  })
  insertRow(db.sqlite, 'room_queue', {
    id: 'q',
    room_id: 'room',
    trigger_id: 'trg_1',
    webhook_id: 'call',
    title: 'Call',
    source: '{}',
    opening: 'Text',
    created_at: NOW,
  })
  storeAgent(db, 'builder', 'codex')
  storeRun(db, 'run', 'builder', 'codex')
  const names = db.sqlite
    .prepare(
      "SELECT name FROM sqlite_schema WHERE type = 'table' AND name != 'schema_migrations' ORDER BY name",
    )
    .all() as { name: string }[]
  const rows = () => names.map(({ name }) => db.sqlite.prepare(`SELECT * FROM "${name}"`).all())
  const [before, schema] = [rows(), schemaRows(db.sqlite)]
  expect(before.flat().length).toBeGreaterThan(5)

  migrate(db, chainTo('score_tasks_and_repeating', 'with'))
  expect(rows()).toEqual(before)
  const added = schemaRows(db.sqlite).filter(({ name }) => !schema.some((old) => old.name === name))
  expect(schemaRows(db.sqlite)).toEqual(expect.arrayContaining(schema))
  expect([...new Set(added.map((one) => one.tbl_name))].toSorted()).toEqual(TABLES)
  expect(db.sqlite.prepare('PRAGMA foreign_key_check').all()).toEqual([])
  expect(db.sqlite.prepare('PRAGMA integrity_check').all()).toEqual([{ integrity_check: 'ok' }])
})

test('R5-1b: a turned-on job has a next time and was not removed', () => {
  for (const enabled of [0, 1, 2])
    for (const next_run_at of [null, NOW])
      for (const removed_at of [null, NOW])
        expect(
          takes('score_repeating', repeating({ enabled, next_run_at, removed_at })),
          JSON.stringify({ enabled, next_run_at, removed_at }),
        ).toBe(enabled === 0 || (enabled === 1 && next_run_at !== null && removed_at === null))
})

test('a job row is refused for each rule it breaks', () => {
  const refused: Row[] = [
    { id: 'st_1' },
    { id: 'rjx1' },
    { title: '' },
    { title: 'a'.repeat(201) },
    { prompt: '' },
    { prompt: 'a'.repeat(32_001) },
    { room_id: 'nowhere' },
    { model: 'not json' },
    { spend_cap_usd: 0 },
    { spend_cap_usd: -1 },
    { next_run_at: '2026-12-22T00:00:00Z' },
  ]
  for (const change of refused)
    expect(takes('score_repeating', repeating(change)), JSON.stringify(change)).toBe(false)
  insert('rooms', room('room'))
  const full = { room_id: 'room', model: '{"model":"m","provider":null}', spend_cap_usd: 0.5 }
  expect(takes('score_repeating', repeating(full))).toBe(true)
})

test('R5-1c: one due time of a job has one row, and is written in one form only', () => {
  insert('score_repeating', repeating())
  insert('score_repeating', repeating({ id: 'rj_2' }))
  insert('score_fires', fire())
  for (const outcome of ['started', 'missed'])
    for (const by_hand of [0, 1])
      expect(takes('score_fires', fire({ outcome, by_hand }))).toBe(false)
  expect(takes('score_fires', fire({ repeating_id: 'rj_2' }))).toBe(true)
  const later = '2026-12-22T00:05:00.000Z'
  expect(takes('score_fires', fire({ due_at: later }))).toBe(true)
  const refused: Row[] = [
    // The time of the first row again, in another spelling: the key alone would take it.
    { due_at: '2026-12-22T00:00:00Z' },
    { due_at: '2026-12-22T00:00Z' },
    { due_at: later, repeating_id: 'rj_3' },
    { due_at: later, missed: -1 },
    { due_at: later, by_hand: 2 },
  ]
  for (const change of refused)
    expect(takes('score_fires', fire(change)), JSON.stringify(change)).toBe(false)
})

test('the outcomes of a fire the database takes are exactly those the contract can read', () => {
  insert('score_repeating', repeating())
  const known: readonly string[] = RepeatingFireSchema.shape.outcome.options
  for (const outcome of [...known, 'late', ''])
    expect(takes('score_fires', fire({ outcome })), outcome).toBe(known.includes(outcome))
})

const STATUSES = ['todo', 'ready', 'scheduled', 'running', 'review', 'blocked', 'done', 'archived']

test('R5-1a: a running task has an agent, a job and a message, and nothing is ready that nobody started', () => {
  for (const status of [...STATUSES, 'triage'])
    for (const wanted of [0, 1, 2])
      for (const assignee of [null, 'builder'])
        for (const job_id of [null, 'job'])
          for (const message_id of [null, 'message'])
            for (const completed_at of [null, NOW]) {
              const row = { status, wanted, assignee, job_id, message_id, completed_at }
              const worked = assignee !== null && job_id !== null && message_id !== null
              expect(takes('score_tasks', task(row)), JSON.stringify(row)).toBe(
                status !== 'triage' &&
                  wanted !== 2 &&
                  (status === 'archived' || (status === 'done') === (completed_at !== null)) &&
                  (status !== 'running' || worked) &&
                  (!['ready', 'running'].includes(status) || wanted === 1),
              )
            }
})

test('R5-1d: a create sent twice with one key makes one task, and a number is given once', () => {
  insert('score_tasks', task({ origin_key: 'key' }))
  const second = task({ id: 'st_2', n: 2 })
  expect(takes('score_tasks', { ...second, origin_key: 'key' })).toBe(false)
  expect(takes('score_tasks', { ...second, origin_key: 'other' })).toBe(true)
  expect(takes('score_tasks', { ...second, n: 1 })).toBe(false)
  // Without a key there is nothing to compare.
  insert('score_tasks', second)
  expect(takes('score_tasks', task({ id: 'st_3', n: 3 }))).toBe(true)
})

test('a task, link or activity row is refused for each rule it breaks', () => {
  const refused: Row[] = [
    { id: 'rj_1' },
    { id: 'stx1' },
    { n: 0 },
    { title: '' },
    { title: 'a'.repeat(1001) },
    { origin: 'robot' },
    { answer: 'not json' },
  ]
  for (const change of refused)
    expect(takes('score_tasks', task(change)), JSON.stringify(change)).toBe(false)
  for (const origin of ['person', 'agent', 'plan', 'hermes'])
    expect(takes('score_tasks', task({ origin })), origin).toBe(true)

  insert('score_tasks', task())
  insert('score_tasks', task({ id: 'st_2', n: 2 }))
  const link = { task_id: 'st_1', depends_on: 'st_2' }
  insert('score_task_links', link)
  expect(takes('score_task_links', link)).toBe(false)
  expect(takes('score_task_links', { ...link, task_id: 'st_2' })).toBe(false)
  expect(takes('score_task_links', { ...link, task_id: 'st_9' })).toBe(false)
  expect(takes('score_task_links', { task_id: 'st_2', depends_on: 'st_9' })).toBe(false)
  const said = { task_id: 'st_1', n: 1, at: NOW, author: 'you', kind: 'comment', text: 'Hi' }
  insert('score_task_activity', said)
  expect(takes('score_task_activity', said)).toBe(false)
  expect(takes('score_task_activity', { ...said, n: 2 })).toBe(true)
  expect(takes('score_task_activity', { ...said, task_id: 'st_9' })).toBe(false)
})

test('the database takes every title, prompt and limit the contract does', () => {
  // Letters of one and of two UTF-16 units, blanks, and the NUL at which SQLite stops counting.
  const unit = fc.constantFrom('a', ' ', '\u20ac', '\u{1f600}', '\0', '\n')
  const text = (most: number) =>
    fc.oneof(
      fc.array(unit, { maxLength: 6 }).map((all) => all.join('')),
      fc.tuple(unit, fc.integer({ min: most - 2, max: most + 2 })).map(([one, n]) => one.repeat(n)),
    )
  const taken = { jobs: 0, tasks: 0 }
  fc.assert(
    fc.property(
      text(200),
      text(32_000),
      text(1000),
      fc.double({ min: 0, max: 10_001, noNaN: true }),
      (title, prompt, taskTitle, cap) => {
        const job = CreateRepeatingJobSchema.safeParse({
          title,
          prompt,
          schedule: 'every 2h',
          spendCapUsd: cap,
        })
        if (job.success) {
          taken.jobs += 1
          const row = { title: job.data.title, prompt: job.data.prompt, spend_cap_usd: cap }
          expect(takes('score_repeating', repeating(row))).toBe(true)
        }
        const made = TaskCreateRequestSchema.safeParse({ title: taskTitle })
        if (made.success) {
          taken.tasks += 1
          expect(takes('score_tasks', task({ title: made.data.title }))).toBe(true)
        }
      },
    ),
    { numRuns: 200 },
  )
  expect(taken.jobs).toBeGreaterThan(10)
  expect(taken.tasks).toBeGreaterThan(30)
})

test('deleting a chat is never held back: its jobs go to the Direct chat, its tasks keep their record', () => {
  insert('rooms', room('room'))
  insert('score_repeating', repeating({ room_id: 'room', spend_cap_usd: 1 }))
  const worked = { assignee: 'builder', wanted: 1, job_id: 'job', message_id: 'm', run_id: 'run' }
  insert('score_tasks', task({ ...worked, room_id: 'room', status: 'running' }))
  // As `deleteRoom` does: the room's own thread goes first.
  sqlite.exec("DELETE FROM jobs WHERE room_id = 'room'; DELETE FROM rooms WHERE id = 'room'")
  expect(sqlite.prepare('SELECT room_id, enabled FROM score_repeating').get()).toEqual({
    room_id: null,
    enabled: 1,
  })
  expect(sqlite.prepare('SELECT room_id, job_id FROM score_tasks').get()).toEqual({
    room_id: 'room',
    job_id: 'job',
  })
})

test('the ids without a foreign key are exactly the listed ones', () => {
  const loose = TABLES.flatMap((table) => {
    const held = (
      sqlite.prepare(`PRAGMA foreign_key_list("${table}")`).all() as { from: string }[]
    ).map((key) => key.from)
    return (sqlite.prepare(`PRAGMA table_info("${table}")`).all() as { name: string }[])
      .filter(({ name }) => name.endsWith('_id') && !held.includes(name))
      .map(({ name }) => `${table}.${name}`)
  })
  expect(loose.toSorted()).toEqual([
    'score_fires.job_id',
    'score_fires.message_id',
    // Agents of three engines have no table in common.
    'score_repeating.agent_id',
    'score_tasks.job_id',
    'score_tasks.message_id',
    'score_tasks.room_id',
    'score_tasks.run_id',
  ])
})
