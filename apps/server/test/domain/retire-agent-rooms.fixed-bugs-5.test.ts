import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import fc from 'fast-check'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { migrate, openDatabase, type ScoreDb } from '../../src/db/index.ts'
import { insertRoom, retireAgentFromRooms } from '../../src/domain/rooms.ts'

// 2.0.1 (9490704a): a removed agent leaves every room's members, stops leading, and its pending turns fail; nobody
// else is touched.
let dir: string
let db: ScoreDb
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'score-retire-'))
  db = openDatabase(join(dir, 'score.db'))
  migrate(db, fileURLToPath(new URL('../../migrations/', import.meta.url)))
  db.sqlite.exec('PRAGMA foreign_keys = OFF')
})
afterEach(() => {
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

const AGENTS = ['lead', 'builder', 'reviewer', 'designer'] as const
let n = 0
const members = fc.subarray([...AGENTS])
const roomShape = fc.record({ members, leads: fc.boolean() })

function addTurn(agent: string, state: string): string {
  const id = `m-${n++}`
  db.sqlite
    .prepare(
      `INSERT INTO message_runs (message_id, room_id, agent_id, chain_id, hop, turn_id, parent_message_id, input, agents, state, created_at)
       VALUES (?, 'x', ?, ?, 0, ?, ?, 'x', '[]', ?, 'now')`,
    )
    .run(id, agent, id, `t-${id}`, id, state)
  return id
}
const runState = (id: string) =>
  (
    db.sqlite.prepare('SELECT state FROM message_runs WHERE message_id = ?').get(id) as {
      state: string
    }
  ).state

test('the agent leaves every room and every lead seat, its pending turns fail, and others stay as they were', () => {
  fc.assert(
    fc.property(
      fc.constantFrom(...AGENTS),
      fc.array(roomShape, { minLength: 1, maxLength: 4 }),
      (gone, shapes) => {
        const rooms = shapes.map((shape, at) => {
          const lead = shape.members[0] ?? null
          const id = `room-${n++}`
          insertRoom(
            db.sqlite,
            {
              id,
              name: `Retire ${id}`,
              kind: 'room',
              leadAgentId: shape.leads ? lead : null,
              members: shape.members,
            },
            '2026-01-01T00:00:00.000Z',
          )
          return { id, lead: shape.leads ? lead : null, members: shape.members, at }
        })
        const pendingGone = addTurn(gone, 'pending')
        const activeGone = addTurn(gone, 'active')
        const pendingOther = addTurn(gone === 'lead' ? 'builder' : 'lead', 'pending')
        retireAgentFromRooms(db.sqlite, gone, '2026-01-02T00:00:00.000Z')
        for (const room of rooms) {
          const row = db.sqlite
            .prepare('SELECT members, lead_agent_id FROM rooms WHERE id = ?')
            .get(room.id) as { members: string; lead_agent_id: string | null }
          expect(JSON.parse(row.members)).toEqual(room.members.filter((id) => id !== gone))
          expect(row.lead_agent_id).toBe(room.lead === gone ? null : room.lead)
        }
        expect(runState(pendingGone)).toBe('failed')
        // A turn already running is the run's own business; another agent's queue is untouched.
        expect(runState(activeGone)).toBe('active')
        expect(runState(pendingOther)).toBe('pending')
      },
    ),
    { numRuns: 40 },
  )
})
