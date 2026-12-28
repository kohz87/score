import { expect, test } from 'vitest'
import { migrate } from '../src/db/index.ts'
import { chainTo, insertRow, migrationDir, open, takesRow, type Row } from './db-helpers.ts'
import { storeProfile, storeRun } from './engines/engines-helpers.ts'

// Decision 239: what the database itself keeps true of a copy.

const AT = '2026-12-28T00:00:00.000Z'
const ID = '00000000-0000-4000-8000-000000000001'
const row = (change: Row = {}): Row => ({
  ...{
    id: ID,
    job_id: 'j',
    agent_id: 'builder',
    root: `/w/_copies/${ID}`,
    source: '/p',
    chosen: '/p',
  },
  ...{ source_ref: 'agent:builder', main: 'main', state: 'ready', branch: 'b', base: 'c' },
  ...{ made_at: AT, used_at: AT, ...change },
})

test('a copy has one row for a chat and agent, lies in a folder of its own name, and is ready only on a branch', () => {
  const { sqlite } = migrated()
  const takes = (change?: Row) => takesRow(sqlite, 'work_copies', row(change))
  expect(takes()).toBe(true)
  expect(takes({ state: 'making', branch: null, base: null })).toBe(true)
  const refused: Row[] = [
    { root: '/w/_copies/other' },
    { root: `w/${ID}` },
    { id: '../x', root: '/w/../x' },
    { source: 'p' },
    { source_ref: 'team:x' },
    { state: 'gone' },
    { branch: null, base: null },
    { base: null },
    { going_branch: 'n' },
    { state: 'making', going_branch: 'n', going_base: 'c' },
    { install_state: 'maybe' },
  ]
  for (const wrong of refused) expect(takes(wrong), JSON.stringify(wrong)).toBe(false)
  insertRow(sqlite, 'work_copies', row())
  const other = ID.replace(/1$/, '2')
  const second = { id: other, root: `/w/_copies/${other}` }
  expect(takes(second)).toBe(false)
  expect(takes({ ...second, agent_id: 'reviewer' })).toBe(true)
  expect(takes({ ...second, job_id: 'k' })).toBe(true)
})
function migrated() {
  const db = open()
  migrate(db, migrationDir)
  return db
}

test('a home with chats and runs keeps every row, and its runs worked in no copy', () => {
  const db = open()
  const { sqlite } = db
  migrate(db, chainTo('work_copies', 'before'))
  storeProfile(db, 'builder', 'codex')
  storeRun(db, 'run', 'builder', 'codex')
  insertRow(sqlite, 'rooms', {
    ...{ id: 'room', name: 'Room', kind: 'direct', members: '["builder"]' },
    ...{ created_at: AT, updated_at: AT },
  })
  const job = String(sqlite.prepare("SELECT id FROM jobs WHERE room_id = 'room'").get()!['id'])
  insertRow(sqlite, 'messages', {
    ...{ id: 'm', room_id: 'room', author_kind: 'you', to: '[]', parts: '[]', refs: '[]' },
    ...{ streaming: 0, created_at: AT, updated_at: AT, job_id: job },
  })
  insertRow(sqlite, 'message_runs', {
    ...{
      message_id: 'reply:t',
      turn_id: 't',
      parent_message_id: 'm',
      chain_id: 'm',
      run_id: 'run',
    },
    ...{ room_id: 'room', agent_id: 'builder', state: 'completed', hop: 0, input: 'x' },
    ...{ job_id: job, agents: '[]', created_at: AT },
  })
  const tables = (
    sqlite
      .prepare(
        "SELECT name FROM sqlite_schema WHERE type = 'table' AND name != 'schema_migrations'",
      )
      .all() as { name: string }[]
  ).map(({ name }) => name)
  const rowsOf = (name: string) => sqlite.prepare(`SELECT * FROM "${name}"`).all()
  const kept = new Map(tables.map((name) => [name, rowsOf(name)]))
  expect(kept.get('message_runs')).toHaveLength(1)
  migrate(db, chainTo('work_copies', 'with'))
  for (const [name, had] of kept)
    expect(rowsOf(name), name).toEqual(
      name === 'message_runs' ? had.map((row) => ({ ...row, work_copy: null })) : had,
    )
  expect(rowsOf('work_copies')).toEqual([])
})
