import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import fc from 'fast-check'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { migrate, openDatabase, type ScoreDb } from '../../src/db/index.ts'
import {
  addSubagentUse,
  effectiveLimits,
  startRoomThreadCount,
} from '../../src/domain/subagents.ts'

// Fixed bug (2329de7d): a room's first message of a request sent a subagent event although the count was already 0.

let dir: string
let db: ScoreDb
let thread: string

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'score-subagents-fixed-6-'))
  db = openDatabase(join(dir, 'score.db'))
  migrate(db, fileURLToPath(new URL('../../migrations/', import.meta.url)))
  db.tx((sqlite) => {
    sqlite
      .prepare(
        `INSERT INTO rooms (id, name, kind, members, created_at, updated_at, role, routing)
         VALUES ('room-1', 'Team', 'room', '[]', 'now', 'now', 'room', 'exchanges')`,
      )
      .run()
  })
  thread = (
    db.sqlite.prepare("SELECT id FROM jobs WHERE room_id = 'room-1' AND is_default = 1").get() as {
      id: string
    }
  ).id
})
afterEach(() => {
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

test('a request that finds the count already at nothing sends no event, and the next request still resets', () => {
  expect(db.tx((sqlite) => startRoomThreadCount(sqlite, thread, 'm1'))).toEqual([])
  db.tx((sqlite) => addSubagentUse(sqlite, thread))
  expect(db.tx((sqlite) => startRoomThreadCount(sqlite, thread, 'm2'))).toHaveLength(1)
  expect(effectiveLimits(db.sqlite, 'lead', thread).used).toBe(0)
})

test('over any run of requests, an event is sent exactly when a request found a count above nothing', () => {
  fc.assert(
    fc.property(fc.array(fc.nat(3), { minLength: 1, maxLength: 12 }), (uses) => {
      db.tx((sqlite) =>
        sqlite
          .prepare('UPDATE jobs SET subagents_used = 0, subagents_chain = NULL WHERE id = ?')
          .run(thread),
      )
      uses.forEach((count, index) => {
        const events = db.tx((sqlite) => startRoomThreadCount(sqlite, thread, `m${index}`))
        const before = index === 0 ? 0 : uses[index - 1]!
        expect(events.length).toBe(before > 0 ? 1 : 0)
        expect(effectiveLimits(db.sqlite, 'lead', thread).used).toBe(0)
        for (let n = 0; n < count; n += 1) db.tx((sqlite) => addSubagentUse(sqlite, thread))
      })
    }),
    { numRuns: 25 },
  )
})
