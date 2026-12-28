import fc from 'fast-check'
import { copyFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { beforeEach, describe, expect, test } from 'vitest'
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

// RT.R3-1: the rehearsal of the `score_approvals` migration, which rebuilds the approvals table (RT-runtime.md 12.1).

const AT = '2026-12-22T00:00:00.000Z'
const ORIGINS = ['score-run', 'gateway', 'kanban']
const KINDS = ['run_request', 'gateway_request', 'transport', 'kanban_grant', 'none']
const STATES = ['intent', 'delivering', 'applied', 'not_pending', 'failed', 'unknown']
const PHASES = [
  'guardian_evaluating',
  'escalated',
  'human_pending',
  'decided',
  'executed',
  'blocked',
  'withdrawn',
  'expired',
]
const STATUSES = ['pending', 'approved', 'denied', 'expired', 'withdrawn', 'unknown']

const PLACE = '{"kind":"docker","network":false,"folder":"/work/example"}'

const plain = (id: string, change: Row = {}): Row => ({
  id,
  origin: 'gateway',
  stage: 'human',
  target_kind: 'none',
  profile: 'builder',
  session_key: 'session',
  surface: 'cli',
  command: 'ls',
  description: 'List files',
  pattern_keys: '[]',
  choices: '["once","deny"]',
  phase: 'human_pending',
  status: 'pending',
  created_at: AT,
  updated_at: AT,
  ...change,
})
const score = (id: string, change: Row = {}): Row =>
  plain(id, {
    origin: 'score-agent',
    target_kind: 'score_tool',
    run_id: 'run',
    request_id: `run:1:${id}`,
    command_digest: 'a'.repeat(64),
    expires_at: AT,
    place: PLACE,
    grant_text: 'This command, in this chat',
    ...change,
  })

const ADDED = ['place', 'grant_text']

/** Everything a rebuild could lose: rows with their column order, columns, indexes, and what points at the table. */
function stateOf(sqlite: DatabaseSync) {
  const all = (sql: string) => sqlite.prepare(sql).all()
  // The two columns the rebuild adds come last and are empty in an older row; they are left out of the comparison.
  const columns = all('PRAGMA table_xinfo(approvals)')
  const added = columns.filter(({ name }) => ADDED.includes(String(name)))
  if (added.length) expect(columns.slice(-2)).toEqual(added)
  const older = (row: Record<string, unknown>) => {
    for (const name of added.map((column) => String(column.name))) expect(row[name]).toBeNull()
    return Object.fromEntries(Object.entries(row).filter(([name]) => !ADDED.includes(name)))
  }
  return {
    // As text, so that the order of the columns counts.
    approvals: all('SELECT * FROM approvals ORDER BY id').map((row) => JSON.stringify(older(row))),
    order: all('SELECT id FROM approvals ORDER BY rowid'),
    deliveries: all('SELECT * FROM approval_deliveries ORDER BY id').map((row) =>
      JSON.stringify(row),
    ),
    columns: columns.filter((column) => !added.includes(column)),
    indexes: all(
      "SELECT name, sql FROM sqlite_schema WHERE type = 'index' AND tbl_name = 'approvals' ORDER BY name",
    ),
    links: all('PRAGMA foreign_key_list(approvals)'),
    // The tables of the rebuild's day; newer ones are in `db-score-tools.test.ts`, `coding-asks.property.test.ts` and
    // `approval-lists-db.property.test.ts`.
    pointing: all(
      "SELECT name, sql FROM sqlite_schema WHERE type = 'table' AND name NOT IN ('approvals', 'score_grants', 'score_tool_runs', 'coding_asks', 'coding_grants', 'coding_allows', 'coding_ask_commands', 'approval_lists', 'server_confirms') AND sql LIKE '%approvals%' ORDER BY name",
    ),
  }
}

test('the rebuild keeps every row, column, link and index of a used table', () => {
  const db = open()
  const { sqlite } = db
  migrate(db, chainTo('score_approvals', 'before'))
  const ids: string[] = []
  for (const origin of ORIGINS)
    for (const kind of KINDS) {
      const n = ids.length
      const id = `a-${String(n).padStart(2, '0')}`
      insertRow(sqlite, 'approvals', {
        ...plain(id),
        origin,
        target_kind: kind,
        stage: n % 2 ? 'guardian' : 'human',
        visible: n % 3 ? 1 : 0,
        run_id: `run-${n}`,
        request_id: `request-${n}`,
        transport_request_id: `transport-${n}`,
        producer_id: 'producer',
        producer_incarnation: 'one',
        gate_id: `gate-${n}`,
        tool_call_id: `call-${n}`,
        turn_id: `turn-${n}`,
        hook_session_id: `hook-${n}`,
        coalesced: n % 2,
        linked_to: ids.at(-1) ?? null,
        kanban_task_id: `task-${n}`,
        kanban_run_id: n % 4 ? n : null,
        kanban_history_id: n % 2 ? `history-${n}` : null,
        command_digest: String(n % 10).repeat(64),
        guardian_verdict: ['approve', 'deny', 'escalate'][n % 3]!,
        decision_choice: ['once', 'session', 'always', 'deny'][n % 4]!,
        decision_by: ['you', 'guardian', 'elsewhere', 'timeout', 'rule'][n % 5]!,
        decided_at: AT,
        closed_reason: 'run_ended',
        closed_at: AT,
        tool_outcome: ['ok', 'blocked', 'error'][n % 3]!,
        phase: PHASES[n % PHASES.length]!,
        status: STATUSES[n % STATUSES.length]!,
        blocking: 'the build',
        expires_at: AT,
        version: n,
      })
      ids.push(id)
    }
  // One row with nothing but what every row needs.
  insertRow(sqlite, 'approvals', plain('a-bare'))
  STATES.forEach((state, n) =>
    insertRow(sqlite, 'approval_deliveries', {
      id: `d-${n}`,
      approval_id: ids[n]!,
      choice: 'once',
      route: n % 2 ? 'port' : 'bridge',
      state,
      created_at: AT,
      updated_at: AT,
    }),
  )
  const before = stateOf(sqlite)
  expect([before.approvals, before.deliveries, before.indexes].map((list) => list.length)).toEqual([
    16,
    6,
    9, // The eight of the design, and the primary key's own.
  ])

  migrate(db, chainTo('score_approvals', 'with'))
  expect(stateOf(sqlite)).toEqual(before)
  expect(sqlite.prepare('PRAGMA foreign_key_check').all()).toEqual([])
  expect(sqlite.prepare('PRAGMA integrity_check').all()).toEqual([{ integrity_check: 'ok' }])
  expect(sqlite.prepare('PRAGMA foreign_keys').get()).toEqual({ foreign_keys: 1 })
  // The links hold afterwards too, from both sides.
  expect(() => sqlite.exec("DELETE FROM approvals WHERE id = 'a-00'")).toThrow(/FOREIGN KEY/)
  expect(takesRow(sqlite, 'approvals', plain('new', { linked_to: 'nowhere' }))).toBe(false)
  // The migrations that follow run on the rebuilt table.
  migrate(db, migrationDir)
  expect(stateOf(sqlite)).toEqual(before)
})

test('the rebuild keeps random rows as they were', () => {
  const base = open()
  migrate(base, chainTo('score_approvals', 'before'))
  const empty = join(dir, 'empty.db')
  base.sqlite.exec(`VACUUM INTO '${empty}'`)
  const chain = chainTo('score_approvals', 'with')
  const text = fc.string({ unit: 'binary', maxLength: 40 })
  const maybe = (value: fc.Arbitrary<string | number>) => fc.option(value, { nil: null })
  const pick = (...values: string[]) => fc.constantFrom(...values)
  const row = fc.record({
    origin: pick(...ORIGINS),
    stage: pick('guardian', 'human'),
    target_kind: pick(...KINDS),
    visible: fc.integer(),
    profile: text,
    session_key: text,
    run_id: maybe(text),
    transport_request_id: maybe(text),
    producer_id: maybe(text),
    tool_call_id: maybe(text),
    surface: text,
    coalesced: fc.integer(),
    kanban_run_id: maybe(fc.maxSafeInteger()),
    command: text,
    command_digest: maybe(text),
    description: text,
    pattern_keys: text,
    choices: text,
    guardian_verdict: maybe(pick('approve', 'deny', 'escalate')),
    decision_choice: maybe(pick('once', 'session', 'always', 'deny')),
    decision_by: maybe(pick('you', 'guardian', 'elsewhere', 'timeout', 'rule')),
    decided_at: maybe(text),
    closed_reason: maybe(text),
    tool_outcome: maybe(pick('ok', 'blocked', 'error')),
    phase: pick(...PHASES),
    status: pick(...STATUSES),
    blocking: maybe(text),
    created_at: text,
    expires_at: maybe(text),
    updated_at: text,
    version: fc.nat(),
  })
  let round = 0
  fc.assert(
    fc.property(fc.array(row, { maxLength: 30 }), (rows) => {
      const home = join(dir, `round-${(round += 1)}`)
      mkdirSync(home)
      copyFileSync(empty, join(home, 'score.db'))
      const db = openDatabase(join(home, 'score.db'))
      connections.push(db)
      rows.forEach((values, n) =>
        insertRow(db.sqlite, 'approvals', {
          ...values,
          // The unique indexes are not what is tested here.
          id: `a-${n}`,
          request_id: n % 2 ? `request-${n}` : null,
          gate_id: n % 3 ? `gate-${n}` : null,
          producer_incarnation: 'one',
          kanban_task_id: `task-${n}`,
          linked_to: n ? `a-${n - 1}` : null,
        }),
      )
      const before = stateOf(db.sqlite)
      migrate(db, chain)
      expect(stateOf(db.sqlite)).toEqual(before)
    }),
    { numRuns: 25 },
  )
})

describe('after the migration', () => {
  let sqlite: DatabaseSync
  beforeEach(() => {
    const db = open()
    migrate(db, migrationDir)
    sqlite = db.sqlite
  })
  const takes = (row: Row) => takesRow(sqlite, 'approvals', row)
  const update = (id: string, change: Row) =>
    sqlite
      .prepare(
        `UPDATE approvals SET ${Object.keys(change)
          .map((name) => `${name} = ?`)
          .join(', ')} WHERE id = ?`,
      )
      .run(...Object.values(change), id)

  test('a Score agent’s approval has a target of its own, and nobody else has that target', () => {
    for (const origin of [...ORIGINS, 'score-agent', 'cron'])
      for (const target_kind of [...KINDS, 'score_tool', 'other']) {
        const known = origin !== 'cron' && target_kind !== 'other'
        const fits = (origin === 'score-agent') === (target_kind === 'score_tool')
        expect(takes(score('a', { origin, target_kind })), `${origin} ${target_kind}`).toBe(
          known && fits,
        )
      }
  })

  test('it has a run, a request, a digest, an end, a place and a grant, and never “always”', () => {
    for (const field of [
      'run_id',
      'request_id',
      'command_digest',
      'expires_at',
      'place',
      'grant_text',
    ]) {
      expect(takes(score('a', { [field]: null })), field).toBe(false)
      expect(takes(plain('a', { [field]: null })), field).toBe(true)
    }
    for (const choice of [null, 'once', 'session', 'deny', 'always']) {
      const change = { decision_choice: choice }
      expect(takes(score('a', change)), String(choice)).toBe(choice !== 'always')
      expect(takes(plain('a', change)), String(choice)).toBe(true)
    }
    insertRow(sqlite, 'approvals', score('a'))
    expect(() => update('a', { decision_choice: 'always' })).toThrow(/CHECK/)
  })

  const asked: Row = {
    decision_choice: 'session',
    decision_by: 'elsewhere',
    profile: 'reviewer',
    session_key: 'other',
    run_id: 'other',
    request_id: 'other',
    command: 'rm -r build',
    command_digest: 'b'.repeat(64),
    place: PLACE.replace('false', 'true'),
    grant_text: 'Every command',
  }

  test('once decided, neither the decision nor what was asked can change', () => {
    const decided = { decision_choice: 'once', decision_by: 'you' }
    insertRow(sqlite, 'approvals', score('a', decided))
    const before = sqlite.prepare('SELECT * FROM approvals').get()
    for (const [field, value] of Object.entries(asked))
      for (const next of [value, null])
        expect(() => update('a', { [field]: next }), field).toThrow()
    for (const [field, value] of Object.entries(asked))
      expect(() => update('a', { [field]: value }), field).toThrow(
        'a decided approval cannot change',
      )
    // Without this the row could become another origin's, and then take another choice.
    expect(() => update('a', { origin: 'gateway', target_kind: 'none' })).toThrow('cannot change')
    expect(sqlite.prepare('SELECT * FROM approvals').get()).toEqual(before)
    // The same decision again, and everything that happens to it later.
    update('a', { ...decided, phase: 'executed', status: 'approved', tool_outcome: 'ok' })
    update('a', { closed_reason: 'run_ended', closed_at: AT, updated_at: AT, version: 2 })
  })

  test('before a decision, and for the other origins, all of it still can', () => {
    insertRow(sqlite, 'approvals', score('open'))
    update('open', asked)
    for (const origin of ORIGINS) {
      const id = `a-${origin}`
      insertRow(
        sqlite,
        'approvals',
        plain(id, { origin, decision_choice: 'once', decision_by: 'you' }),
      )
      update(id, { ...asked, request_id: id, decision_choice: 'always' })
      update(id, { decision_choice: null, decision_by: null })
    }
  })

  // The review of RT.R3-1, finding 2: a late answer made an expired row read "approved".
  test('once ended without an answer, it never gets one, and stays ended', () => {
    const ended = { closed_reason: 'expired', closed_at: AT, phase: 'expired', status: 'expired' }
    insertRow(sqlite, 'approvals', score('a', ended))
    const before = sqlite.prepare('SELECT * FROM approvals').get()
    for (const choice of ['once', 'session', 'deny'])
      expect(() => update('a', { decision_choice: choice, decision_by: 'you' })).toThrow('closed')
    for (const [field, value] of Object.entries(asked))
      expect(() => update('a', { [field]: value }), field).toThrow('closed')
    for (const closed_reason of [null, 'run_ended'])
      expect(() => update('a', { closed_reason })).toThrow('closed')
    expect(() => update('a', { origin: 'gateway', target_kind: 'none' })).toThrow('closed')
    expect(sqlite.prepare('SELECT * FROM approvals').get()).toEqual(before)
    // Hermes can still tell of an answer after its own row was closed.
    insertRow(sqlite, 'approvals', plain('b', ended))
    update('b', { decision_choice: 'once', decision_by: 'elsewhere' })
  })

  test('a stored place is one the code can read', () => {
    for (const place of [
      '',
      'docker',
      '5',
      'null',
      '[]',
      '{}',
      PLACE.replace('docker', 'host'),
      PLACE.replace('"docker"', 'null'),
      PLACE.replace('false', '0'),
      PLACE.replace('false', 'null'),
      PLACE.replace('"/work/example"', 'null'),
      PLACE.replace('"/work/example"', '5'),
    ])
      expect(takes(score('a', { place })), place).toBe(false)
    expect(takes(score('a', { place: PLACE.replace('docker', 'local') }))).toBe(true)
  })
})
