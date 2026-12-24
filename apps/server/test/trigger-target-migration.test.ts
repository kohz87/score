import type { DatabaseSync } from 'node:sqlite'
import { expect, test } from 'vitest'
import { migrate } from '../src/db/index.ts'
import { targetProblem } from '../src/domain/triggers/trigger-target.ts'
import { live } from '../src/domain/triggers/trigger-rows.ts'
import { workState } from '../src/domain/triggers/work-state.ts'
import { chainTo, insertRow, open, takesRow, type Row } from './db-helpers.ts'

// RT.U3-16: the rehearsal on a used database. Old triggers keep what they had, and a call that waited then can be asked about.

const AT = '2026-12-23T00:00:00.000Z'
const room = (id: string, over: Row = {}): Row => ({
  ...{ id, name: id, kind: 'room', role: 'team', members: '["lead"]', lead_agent_id: 'lead' },
  ...{ created_at: AT, updated_at: AT, ...over },
})
const trigger = (id: string, team: string | null): Row => ({
  ...{ id, name: id, app: 'Portal', secret_sealed: 'x', mapping: '{}', template: 'Go' },
  ...{ report_back: '{"mode":"off"}', created_at: AT, updated_at: AT, team_room_id: team },
})
const all = (sqlite: DatabaseSync, sql: string) => sqlite.prepare(sql).all()

test('a team that is gone or archived was served by the first team, and still is; every other trigger is as it was', () => {
  const db = open()
  const { sqlite } = db
  migrate(db, chainTo('trigger_target', 'before'))
  for (const row of [
    room('first', { team_everyone: 1 }),
    room('second'),
    room('old', { archived: 1 }),
    room('plain', { role: 'room' }),
  ])
    insertRow(sqlite, 'rooms', row)
  const teams = { a: null, b: 'second', c: 'old', d: 'deleted', e: 'plain' }
  for (const [id, team] of Object.entries(teams)) insertRow(sqlite, 'triggers', trigger(id, team))
  insertRow(sqlite, 'room_queue', {
    ...{ id: 'q_1', room_id: 'second', trigger_id: 'b', webhook_id: 'w', title: 'T' },
    ...{ source: '{}', opening: 'Go', created_at: AT },
  })
  // A schedule's work waits in the same queue, and has no app that asks.
  insertRow(sqlite, 'room_queue', {
    ...{ id: 'q_2', room_id: 'second', trigger_id: 'sch', webhook_id: 'w', title: 'T' },
    ...{ source: '{}', opening: 'Go', created_at: AT },
  })
  const kept = 'SELECT id, name, secret_sealed, mapping, template, report_back FROM triggers'
  const before = [all(sqlite, kept), all(sqlite, 'SELECT * FROM room_queue')]
  migrate(db, chainTo('trigger_target', 'with'))
  expect([all(sqlite, kept), all(sqlite, 'SELECT * FROM room_queue')]).toEqual(before)
  expect(all(sqlite, 'SELECT id, team_room_id, agent_id FROM triggers ORDER BY id')).toEqual([
    { id: 'a', team_room_id: null, agent_id: null },
    { id: 'b', team_room_id: 'second', agent_id: null },
    { id: 'c', team_room_id: null, agent_id: null },
    { id: 'd', team_room_id: null, agent_id: null },
    { id: 'e', team_room_id: null, agent_id: null },
  ])
  for (const id of Object.keys(teams)) expect(targetProblem(sqlite, live(sqlite, id))).toBeNull()
  expect(workState(sqlite, 'b', 'q_1')).toBe('queued')
  expect(all(sqlite, 'SELECT queue_id FROM trigger_waits')).toEqual([{ queue_id: 'q_1' }])

  const wait = (over: Row): Row => ({ queue_id: 'q', trigger_id: 'b', webhook_id: 'n', ...over })
  expect(takesRow(sqlite, 'trigger_waits', wait({}))).toBe(true)
  // One place in the queue for each call that waits, and none that waits and is a job already.
  expect(takesRow(sqlite, 'trigger_waits', wait({ webhook_id: 'w' }))).toBe(false)
  expect(takesRow(sqlite, 'trigger_waits', wait({ webhook_id: 'w', waiting: 0 }))).toBe(true)
  expect(takesRow(sqlite, 'trigger_waits', wait({ job_id: 'j' }))).toBe(false)
  expect(takesRow(sqlite, 'trigger_waits', wait({ waiting: 2 }))).toBe(false)
})
