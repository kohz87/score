import { GoalOutcomeSchema, GoalPauseReasonSchema, GoalStateSchema } from '@score/contract'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import { join } from 'node:path'
import { migrate, openDatabase } from '../src/db/index.ts'
import { chainTo, connections, dir, insertRow, migrationDir, open, takesRow, type Row } from './db-helpers.ts' // prettier-ignore

// Decision 240: the tables of goals, every rule with its counterexample (docs/invariants/v2-runtime.md, LW-a).

const AT = '2026-12-28T08:00:00.000Z'
const goal = (id: string, change: Row = {}): Row => ({
  ...{ id, room_id: 'r', job_id: `job-${id}`, message_id: `m-${id}`, state: 'filling' },
  ...{ created_at: AT, updated_at: AT, ...change },
})
const paused = { state: 'paused', started_at: AT, paused_at: AT, pause_reason: 'you' }
const ended = { state: 'ended', started_at: AT, ended_at: AT, outcome: 'met' }
const part = (id: string, change: Row = {}): Row => ({
  ...{ id, goal_id: 'g', round: 1, parent_id: 'first', depth: 1, from_agent: 'atlas' },
  ...{ agent_id: 'birch', words: 'Look', state: 'waits', news: 0, given_at: AT, ...change },
})
const tick = (change: Row = {}): Row => ({
  ...{ goal_id: 'g', round: 1, line_id: 'a', kind: 'see', words: 'It is there', commit_id: 'c1' },
  ...{ agent_id: 'birch', met: 1, at: AT, ...change },
})

function migrated() {
  const db = open()
  migrate(db, migrationDir)
  return db
}
function home() {
  const { sqlite } = migrated()
  insertRow(sqlite, 'goals', goal('g', { state: 'running', started_at: AT, round: 1 }))
  insertRow(sqlite, 'goal_orders', { goal_id: 'g', n: 1, orders: '{}', written_at: AT })
  insertRow(sqlite, 'goal_rounds', { goal_id: 'g', round: 1, orders_n: 1, started_at: AT })
  const first = { parent_id: null, depth: 0, from_agent: null, agent_id: 'atlas', state: 'working' }
  insertRow(sqlite, 'goal_parts', part('first', first))
  return sqlite
}

test('it only adds: a home keeps every table it had', () => {
  const db = open()
  migrate(db, chainTo('goals', 'before'))
  const names = () =>
    db.sqlite.prepare("SELECT name, sql FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%' ORDER BY name").all() // prettier-ignore
  const before = names()
  migrate(db, chainTo('goals', 'with'))
  const after = names()
  expect(after).toEqual(expect.arrayContaining(before))
  const added = after.filter((row) => !before.some(({ name }) => name === row['name']))
  expect(added.every((row) => String(row['name']).startsWith('goal'))).toBe(true)
})

test('a home from before long work (0163) gets 0164 to 0169 in order, keeps its rows, and ends like a new one', () => {
  const old = open()
  migrate(old, chainTo('phone_notes', 'with'))
  const agent = { id: 'atlas', name: 'Atlas', runtime: 'claude-code', workspace: '/srv/atlas' }
  const looks = { permission: 'workspace-write', color: '#000000', shape: 'ball', created_at: AT }
  insertRow(old.sqlite, 'coding_agents', { ...agent, ...looks })
  migrate(old, migrationDir)
  const versions = old.sqlite.prepare('SELECT version FROM schema_migrations WHERE version > 163 ORDER BY rowid').all() // prettier-ignore
  expect(versions.slice(0, 6).map(({ version }) => version)).toEqual([164, 165, 166, 167, 168, 169])
  // Nothing of long work is on by itself.
  expect(old.sqlite.prepare('SELECT * FROM coding_agents').all()).toMatchObject([{ ...agent, ...looks, long_work: 0, long_background: 1 }]) // prettier-ignore
  const schemaOf = ({ sqlite }: typeof old) =>
    sqlite.prepare('SELECT type, name, sql FROM sqlite_schema ORDER BY type, name').all()
  const fresh = openDatabase(join(dir, 'fresh', 'score.db'))
  connections.push(fresh)
  migrate(fresh, migrationDir)
  expect(schemaOf(old)).toEqual(schemaOf(fresh))
})

test('the names of the contract are those that the tables take', () => {
  const sqlite = home()
  for (const state of GoalStateSchema.options) {
    const row = state === 'paused' ? paused : state === 'ended' ? ended : { state, started_at: state === 'filling' ? null : AT } // prettier-ignore
    expect(takesRow(sqlite, 'goals', goal('x', row)), state).toBe(true)
  }
  for (const pause_reason of GoalPauseReasonSchema.options)
    expect(takesRow(sqlite, 'goals', goal('x', { ...paused, pause_reason }))).toBe(true)
  for (const outcome of GoalOutcomeSchema.options)
    expect(takesRow(sqlite, 'goals', goal('x', { ...ended, outcome, started_at: outcome === 'discarded' ? null : AT }))).toBe(true) // prettier-ignore
})

test.each<[string, Row]>([
  ['another state', { state: 'done' }],
  ['paused without a reason', { ...paused, pause_reason: null }],
  ['a reason without a pause', { pause_reason: 'you' }],
  ['paused for an empty reason', { ...paused, pause_reason: '' }],
  ['ended without an outcome', { ...ended, outcome: null }],
  ['an outcome before the end', { outcome: 'met' }],
  ['started while it is filled in', { started_at: AT }],
  ['at work and never started', { state: 'running' }],
  ['met and never started', { ...ended, started_at: null }],
  ['discarded after its start', { ...ended, outcome: 'discarded' }],
  ['a round before the start', { round: 1 }],
  ['the message of another goal', { message_id: 'm-g' }],
  ['a second open goal in the chat', { job_id: 'job-g' }],
])('no goal: %s', (_, change) => {
  expect(takesRow(home(), 'goals', goal('x', change))).toBe(false)
})
test('an ended goal leaves room for the next one', () => {
  expect(takesRow(home(), 'goals', goal('x', { ...ended, job_id: 'job-g' }))).toBe(true)
})

test.each<[string, Row]>([
  ['given to oneself', { agent_id: 'atlas' }],
  ['a sub-agent of somebody else', { own: 1 }],
  ['a second first part', { parent_id: null, depth: 0, from_agent: null }],
  ['above the first one', { depth: -1 }],
  ['fewer than no restarts', { restarts: -1 }],
  ['given by nobody', { from_agent: null }],
  ['done without an end', { state: 'done' }],
  ['at work and ended', { ended_at: AT }],
  ['works and waits for somebody', { state: 'working', waits_for: 'atlas' }],
  ['changed without a commit', { changed: 1 }],
  ['of a round that isn’t there', { round: 2 }],
])('no part: %s', (_, change) => {
  const sqlite = home()
  expect(takesRow(sqlite, 'goal_parts', part('p'))).toBe(true)
  expect(takesRow(sqlite, 'goal_parts', part('p', change))).toBe(false)
})

test('another reason to pause and a deeper part need no new table', () => {
  const sqlite = home()
  const later = { ...paused, pause_reason: 'a reason that comes later' }
  expect(takesRow(sqlite, 'goals', goal('x', later))).toBe(true)
  expect(takesRow(sqlite, 'goal_parts', part('p', { depth: 9 }))).toBe(true)
})

test('a tick is for a command by Score, or for a thing seen by an agent, and stays', () => {
  const sqlite = home()
  expect(takesRow(sqlite, 'goal_ticks', tick())).toBe(true)
  expect(takesRow(sqlite, 'goal_ticks', tick({ kind: 'command', agent_id: null }))).toBe(true)
  expect(takesRow(sqlite, 'goal_ticks', tick({ kind: 'command' }))).toBe(false)
  expect(takesRow(sqlite, 'goal_ticks', tick({ agent_id: null }))).toBe(false)
  insertRow(sqlite, 'goal_ticks', tick())
  expect(() => sqlite.exec('UPDATE goal_ticks SET met = 0')).toThrow('stays as it was written')
})

test('orders that a round has worked by are never written again', () => {
  const sqlite = home()
  insertRow(sqlite, 'goal_orders', { goal_id: 'g', n: 2, orders: '{}', written_at: AT })
  expect(() => sqlite.exec("UPDATE goal_orders SET orders = '[]' WHERE n = 1")).toThrow('worked by')
  sqlite.exec("UPDATE goal_orders SET orders = '[]' WHERE n = 2")
})

test('whatever is written in whatever order, a chat has one open goal at most', () => {
  const states: Row[] = [{ state: 'filling' }, { state: 'waiting', started_at: AT }, paused, ended]
  const step = fc.record({ job: fc.constantFrom('a', 'b'), state: fc.constantFrom(...states) })
  const { sqlite } = migrated()
  fc.assert(
    fc.property(fc.array(step, { maxLength: 8 }), (steps) => {
      sqlite.exec('DELETE FROM goals')
      const open = new Set<string>()
      for (const [n, { job, state }] of steps.entries()) {
        const row = goal(`x${n}`, { ...state, job_id: job })
        const fits = state === ended || !open.has(job)
        expect(takesRow(sqlite, 'goals', row)).toBe(fits)
        if (!fits) continue
        insertRow(sqlite, 'goals', row)
        if (state !== ended) open.add(job)
      }
    }),
  )
})
