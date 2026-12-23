import type { DatabaseSync } from 'node:sqlite'
import { expect, test } from 'vitest'
import { ApprovalPlaceKindSchema } from '@score/contract'
import { migrate } from '../src/db/index.ts'
import { chainTo, insertRow, migrationDir, open, takesRow, type Row } from './db-helpers.ts'
import { storeAgent, storeProfile, storeRun } from './engines/engines-helpers.ts'

// RT.R6-1: the rehearsal of the `desks` migration, which rebuilds `approvals` for one CHECK, and what its new CHECKs hold.

const AT = '2026-12-22T00:00:00.000Z'
const LATER = '2026-12-23T00:00:00.000Z'
const DIGEST = 'a'.repeat(64)
const all = (sqlite: DatabaseSync, sql: string) => sqlite.prepare(sql).all()
/** As text and in the order they are stored, so that the order of rows and columns counts. */
const rowsOf = (sqlite: DatabaseSync) =>
  Object.fromEntries(
    (
      all(
        sqlite,
        "SELECT name FROM sqlite_schema WHERE type = 'table' AND name != 'schema_migrations' ORDER BY name",
      ) as { name: string }[]
    ).map(({ name }) => [
      name,
      all(sqlite, `SELECT * FROM "${name}"`).map((row) => JSON.stringify(row)),
    ]),
  )
const schemaOf = (sqlite: DatabaseSync) =>
  Object.fromEntries(
    (
      all(sqlite, 'SELECT type, name, sql FROM sqlite_schema') as {
        type: string
        name: string
        sql: string | null
      }[]
    ).map(({ type, name, sql }) => [`${type} ${name}`, sql]),
  )
const bare = (sql: string) => sql.replace(/--.*$/gm, '').replace(/\s+/g, ' ').replaceAll('"', '')
const sound = (sqlite: DatabaseSync) => {
  expect(all(sqlite, 'PRAGMA foreign_key_check')).toEqual([])
  expect(all(sqlite, 'PRAGMA integrity_check')).toEqual([{ integrity_check: 'ok' }])
  expect(all(sqlite, 'PRAGMA foreign_keys')).toEqual([{ foreign_keys: 1 }])
}

const placeAt = (kind: string) => JSON.stringify({ kind, network: false, folder: '/work/example' })
const plain = (id: string, change: Row = {}): Row => ({
  ...{ id, origin: 'gateway', stage: 'human', target_kind: 'none', profile: 'builder' },
  ...{ session_key: 'session', surface: 'cli', command: 'ls', description: 'List files' },
  ...{ pattern_keys: '[]', choices: '["once","deny"]', phase: 'human_pending', status: 'pending' },
  ...{ created_at: AT, updated_at: AT, ...change },
})
const score = (id: string, change: Row = {}): Row =>
  plain(id, {
    ...{ origin: 'score-agent', target_kind: 'score_tool', run_id: 'run', surface: 'score' },
    ...{ request_id: `run:1:${id}`, command_digest: DIGEST, expires_at: LATER },
    ...{ place: placeAt('docker'), grant_text: 'This command', ...change },
  })
const YES = { decision_choice: 'once', decision_by: 'you', decided_at: AT, status: 'approved' }

/** Approvals of every origin with every column filled somewhere, and everything that points at one. */
function fill(sqlite: DatabaseSync): void {
  const kinds = ['run_request', 'gateway_request', 'transport', 'kanban_grant', 'none']
  let last: string | null = null
  // Not in the order of their ids: a rebuild that sorts would show.
  for (const [n, origin] of ['kanban', 'score-run', 'gateway'].entries())
    for (const [k, target_kind] of kinds.entries()) {
      const id = `${origin}-${9 - k}`
      insertRow(sqlite, 'approvals', {
        ...plain(id, { origin, target_kind, stage: k % 2 ? 'guardian' : 'human', visible: k % 2 }),
        ...{ run_id: `r-${id}`, request_id: `q-${id}`, transport_request_id: `t-${id}` },
        ...{ producer_id: 'p', producer_incarnation: 'one', gate_id: `g-${id}` },
        ...{ tool_call_id: 'call', turn_id: 'turn', hook_session_id: 'hook', coalesced: k },
        ...{ linked_to: last, kanban_task_id: id, kanban_run_id: k % 2 ? k : null },
        ...{ kanban_history_id: 'h', command_digest: DIGEST, blocking: 'the build', version: n },
        ...{ guardian_verdict: ['approve', 'deny', 'escalate'][n]! },
        ...{ decision_choice: ['once', 'session', 'always', 'deny'][k % 4]!, decided_at: AT },
        ...{ decision_by: ['you', 'guardian', 'elsewhere', 'timeout', 'rule'][k]! },
        ...{ closed_reason: 'run_ended', closed_at: AT, tool_outcome: 'ok', expires_at: AT },
        ...{ phase: 'executed', status: 'approved', command: 'rm — ünï 🎨\r\n' },
      })
      last = id
    }
  insertRow(sqlite, 'approvals', score('waits'))
  insertRow(sqlite, 'approvals', score('local', { place: placeAt('local') }))
  insertRow(sqlite, 'approvals', score('once', YES))
  insertRow(sqlite, 'approvals', score('session', { ...YES, decision_choice: 'session' }))
  insertRow(
    sqlite,
    'approvals',
    score('ended', { ...{ closed_reason: 'expired', closed_at: AT, phase: 'expired' }, status: 'expired' }), // prettier-ignore
  )
  insertRow(sqlite, 'approval_deliveries', {
    ...{ id: 'd', approval_id: 'gateway-9', choice: 'once', route: 'port', state: 'applied' },
    ...{ created_at: AT, updated_at: AT },
  })
  insertRow(sqlite, 'rooms', {
    ...{ id: 'room', name: 'Room', kind: 'room', members: '["builder"]' },
    ...{ created_at: AT, updated_at: AT },
  })
  const [job] = all(sqlite, "SELECT id FROM jobs WHERE room_id = 'room'") as { id: string }[]
  insertRow(sqlite, 'score_sessions', {
    ...{ agent_id: 'builder', session_id: 's', room_id: 'room', job_id: job!.id, created_at: AT },
  })
  insertRow(sqlite, 'score_grants', {
    ...{ approval_id: 'session', agent_id: 'builder', session_id: 's', grant_key: 'k' },
    ...{ created_at: AT, ended_at: null },
  })
  const runs = [
    ['table', null],
    ['approval', 'once'],
    ['approval', 'session'],
    ['grant', 'session'],
  ] as const
  for (const [call, [allowed_by, approval_id]] of runs.entries())
    insertRow(sqlite, 'score_tool_runs', {
      ...{ request_id: `run:1:${call}`, run_id: 'run', step: 1, call, tool: 'shell' },
      ...{ digest: DIGEST, allowed_by, approval_id, state: call ? 'ok' : 'started' },
      ...{ started_at: AT, ended_at: call ? LATER : null },
    })
}

test('a used database keeps every row, index, trigger and CHECK but the one', () => {
  const db = open()
  const { sqlite } = db
  migrate(db, chainTo('desks', 'before'))
  storeProfile(db, 'builder', 'score')
  storeProfile(db, 'reviewer', 'score', true)
  storeProfile(db, 'lead', 'hermes')
  storeAgent(db, 'designer', 'codex')
  storeRun(db, 'run', 'builder', 'score')
  fill(sqlite)
  const [rows, schema] = [rowsOf(sqlite), schemaOf(sqlite)]
  expect(
    ['approvals', 'approval_deliveries', 'score_grants', 'score_tool_runs'].map(
      (name) => rows[name]!.length,
    ),
  ).toEqual([20, 1, 1, 4])

  migrate(db, chainTo('desks', 'with'))
  expect(rowsOf(sqlite)).toEqual({
    ...rows,
    // Nobody gets the new right by it.
    agent_profiles: rows.agent_profiles!.map((row) => row.replace(/\}$/, ',"screen":0}')),
    score_desks: [],
  })
  const now = schemaOf(sqlite)
  const changed = Object.keys({ ...schema, ...now })
    .filter((name) => now[name] !== schema[name])
    .sort()
  expect(changed).toEqual([
    'index score_desks_open',
    'index sqlite_autoindex_score_desks_1',
    'table agent_profiles',
    'table approvals',
    'table score_desks',
  ])
  expect(
    Object.keys(now).filter((name) => /^(?:index|trigger) approvals_/.test(name)),
  ).toHaveLength(
    9, // The eight indexes and the trigger.
  )
  const kinds = "('docker','local')"
  expect(bare(schema['table approvals']!)).toContain(kinds)
  expect(bare(now['table approvals']!)).toBe(
    bare(schema['table approvals']!).replace(kinds, "('docker','local','desk','shared-desk')"),
  )
  const column = ', screen INTEGER NOT NULL DEFAULT 0 CHECK (screen IN (0, 1))'
  expect(bare(now['table agent_profiles']!).replace(column, '')).toBe(
    bare(schema['table agent_profiles']!),
  )
  sound(sqlite)

  // The trigger holds for rows from before, and the links from both sides.
  for (const change of [
    "decision_choice = 'deny'",
    `place = '${placeAt('shared-desk')}'`,
    "grant_text = 'Everything'",
  ])
    for (const id of ['once', 'session', 'ended'])
      expect(() => sqlite.exec(`UPDATE approvals SET ${change} WHERE id = '${id}'`), id).toThrow(
        'a decided approval cannot change, nor a closed one',
      )
  sqlite.exec(`UPDATE approvals SET place = '${placeAt('desk')}' WHERE id = 'waits'`)
  for (const id of ['kanban-9', 'session', 'once'])
    expect(() => sqlite.exec(`DELETE FROM approvals WHERE id = '${id}'`), id).toThrow(/FOREIGN KEY/)
  const grant = { agent_id: 'builder', session_id: 's', grant_key: 'other', created_at: AT }
  expect(takesRow(sqlite, 'score_grants', { ...grant, approval_id: 'nobody' })).toBe(false)
  expect(takesRow(sqlite, 'score_grants', { ...grant, approval_id: 'waits' })).toBe(true)
})

test('on a new database: the four places of the contract and no fifth, and one open box per desk (R6-1a, R6-1c)', () => {
  const db = open()
  const { sqlite } = db
  migrate(db, migrationDir)
  sound(sqlite)
  const takes = (place: string) => takesRow(sqlite, 'approvals', score('a', { place }))
  expect(ApprovalPlaceKindSchema.options).toHaveLength(4)
  for (const kind of ApprovalPlaceKindSchema.options) expect(takes(placeAt(kind)), kind).toBe(true)
  for (const kind of ['host', 'Desk', 'desk ', 'shared', 'own', ''])
    expect(takes(placeAt(kind)), kind).toBe(false)

  storeProfile(db, 'builder', 'score')
  expect(all(sqlite, 'SELECT screen FROM agent_profiles')).toEqual([{ screen: 0 }])
  expect(() => sqlite.exec('UPDATE agent_profiles SET screen = 2')).toThrow(/CHECK/)
  expect(() => sqlite.exec('UPDATE agent_profiles SET screen = NULL')).toThrow(/NOT NULL/)

  const box = { id: 'one', desk: 'builder', pid: 5, process_start: '77', started_at: AT }
  insertRow(sqlite, 'score_desks', box)
  expect(takesRow(sqlite, 'score_desks', { ...box, id: 'two' })).toBe(false)
  expect(takesRow(sqlite, 'score_desks', { ...box, id: 'two', desk: 'shared' })).toBe(true)
  // One that ended is no second one, before or after.
  expect(takesRow(sqlite, 'score_desks', { ...box, id: 'two', gone_at: LATER })).toBe(true)
  sqlite.exec(`UPDATE score_desks SET gone_at = '${LATER}'`)
  insertRow(sqlite, 'score_desks', { ...box, id: 'two' })
  expect(() => sqlite.exec("UPDATE score_desks SET gone_at = NULL WHERE id = 'one'")).toThrow(
    /UNIQUE/,
  )
  // A pid without its start time could be somebody else's by now.
  for (const half of [{ pid: null }, { process_start: null }])
    expect(takesRow(sqlite, 'score_desks', { ...box, id: 'x', desk: 'lead', ...half })).toBe(false)
  expect(
    takesRow(sqlite, 'score_desks', { ...box, id: 'x', desk: 'lead', pid: null, process_start: null }), // prettier-ignore
  ).toBe(true)
})
