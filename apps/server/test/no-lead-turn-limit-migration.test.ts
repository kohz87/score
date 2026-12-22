import { cpSync, mkdirSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { migrate } from '../src/db/index.ts'
import { leadTurnLimit, readOrch } from '../src/domain/orchestration/store.ts'
import { dir, migrationDir, open } from './db-helpers.ts'

// Decision 197, migration 0122: 8 and 20 were what the start forms sent by themselves, so a run that still goes on loses
// them; any other number was picked by a person and stays, and a run that ended keeps what it says.

const AT = '2026-12-22T00:00:00.000Z'

test('a run that goes on keeps only a turn limit a person surely chose', () => {
  const old = join(dir, 'up-to-0121')
  mkdirSync(old)
  for (const name of readdirSync(migrationDir))
    if (name.endsWith('.sql') && name < '0122') cpSync(join(migrationDir, name), join(old, name))
  const db = open()
  const { sqlite } = db
  migrate(db, old)
  const cases: {
    turns: number
    status: string
    planner: string
    until: number
    left: number | null
  }[] = []
  for (const turns of [1, 7, 8, 9, 19, 20, 21, 40])
    for (const status of ['running', 'paused', 'succeeded', 'stopped'])
      for (const planner of ['lead', 'workflow'])
        for (const until of planner === 'lead' ? [0, 1] : [0]) {
          const open = status === 'running' || status === 'paused'
          const gone = until === 1 || (planner === 'lead' && open && [8, 20].includes(turns))
          cases.push({ turns, status, planner, until, left: gone ? null : turns })
        }
  cases.forEach(({ turns, status, planner, until }, at) => {
    const room = `room-${at}`
    sqlite
      .prepare(
        `INSERT INTO rooms (id, name, kind, members, created_at, updated_at) VALUES (?, ?, 'room', '["lead"]', ?, ?)`,
      )
      .run(room, room, AT, AT)
    sqlite
      .prepare(
        `INSERT INTO messages (id, room_id, author_kind, "to", parts, refs, streaming, created_at, updated_at)
         VALUES (?, ?, 'you', '[]', '[]', '[]', 0, ?, ?)`,
      )
      .run(`m-${at}`, room, AT, AT)
    sqlite
      .prepare(
        `INSERT INTO briefs (id, room_id, title, started_at, started_by) VALUES (?, ?, 'Run', ?, 'you')`,
      )
      .run(`m-${at}`, room, AT)
    sqlite
      .prepare(
        `INSERT INTO orchestrations (id, title, goal, planner, lead_agent_id, lead_incarnation, allowed_agents, room_id,
           brief_id, gate_policy, max_steps, max_lead_turns, max_concurrent_steps, lead_turn_estimate_usd,
           step_estimate_usd, status, acknowledgement, preflight, reserve_bytes, until_stopped, created_at, updated_at)
         VALUES (?, 'Run', 'Goal', ?, ?, ?, '["builder"]', ?, ?, 'none', 12, ?, 2, 0.25, 0.5, ?, '{}', '{}', 0, ?, ?, ?)`,
      )
      .run(
        ...([`orc-${at}`, planner] as const),
        ...(planner === 'lead' ? (['lead', 'untracked'] as const) : ([null, null] as const)),
        ...([room, `m-${at}`, turns, status, until, AT, AT] as const),
      )
  })
  migrate(db, migrationDir)
  expect(sqlite.prepare('PRAGMA foreign_key_check').all()).toEqual([])
  cases.forEach((one, at) =>
    expect({ ...one, left: leadTurnLimit(readOrch(sqlite, `orc-${at}`)!) }).toEqual(one),
  )
})
