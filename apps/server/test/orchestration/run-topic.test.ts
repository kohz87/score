import { afterEach, expect, test } from 'vitest'
import { approvalRoomIds } from '../../src/domain/approval-store.ts'
import { insertRoom } from '../../src/domain/rooms.ts'
import { create, harness, type Harness } from './harness.ts'
import { agent, definition, edge, end, start, wfHarness } from '../workflows/wf-harness.ts'

// 3.23.0 (chats stage 3): a run started from a chat becomes a topic of that chat in the same transaction.
let h: Harness | undefined
afterEach(async () => {
  await h?.close()
  h = undefined
})

function chat(target: Harness, id = 'room-chat') {
  target.db.sqlite.exec('BEGIN')
  insertRoom(
    target.db.sqlite,
    {
      id,
      name: `Chat ${id}`,
      kind: 'room',
      leadAgentId: 'lead',
      members: ['lead', 'builder', 'reviewer'],
      routing: 'exchanges',
    },
    new Date().toISOString(),
  )
  target.db.sqlite.exec('COMMIT')
  return id
}

const topics = (target: Harness, roomId: string) =>
  target.rows<{ id: string; title: string; recipe_kind: string; recipe_ref: string }>(
    'SELECT id, title, recipe_kind, recipe_ref FROM jobs WHERE room_id = ? AND is_default = 0',
    roomId,
  )

test('an orchestration with a topic makes the run and its linked topic in one call', async () => {
  h = await harness()
  const roomId = chat(h)
  const made = await h.orch.create(
    create({ topic: { roomId, title: 'Release notes', exchangeBudget: 6 } }),
  )
  expect(made.topicId).toBeDefined()
  const rows = topics(h, roomId)
  expect(rows).toEqual([
    {
      id: made.topicId,
      title: 'Release notes',
      recipe_kind: 'orchestration',
      recipe_ref: made.orchestration.id,
    },
  ])
  // Without a topic nothing is made in any chat, and no topic id is returned.
  const plain = await h.orch.create(create())
  expect(plain.topicId).toBeUndefined()
  expect(topics(h, roomId)).toHaveLength(1)
})

test('the card of a job’s worker belongs to the chat of the job too', async () => {
  h = await harness()
  const roomId = chat(h)
  const { orchestration, topicId } = await h.orch.create(
    create({ topic: { roomId, title: 'Release notes' } }),
  )
  const hidden = `room-${orchestration.id}`
  const insert = h.db.sqlite.prepare(
    `INSERT INTO message_runs (message_id, run_id, room_id, agent_id, chain_id, hop, turn_id, parent_message_id, input, agents, state, created_at)
     VALUES (?, ?, ?, 'builder', ?, 0, ?, ?, 'Example', '["builder"]', 'completed', ?)`,
  )
  const goal = `orc-goal:${orchestration.id}`
  const at = new Date().toISOString()
  for (const [turn, runId, room] of [
    ['one', 'run-worker', hidden],
    ['two', 'run-chat', roomId],
  ] as const) {
    h.db.sqlite
      .prepare(
        `INSERT INTO runs (id, profile, origin, status, started_at, updated_at)
         VALUES (?, 'builder', 'score', 'completed', ?, ?)`,
      )
      .run(runId, at, at)
    insert.run(`reply-${turn}`, runId, room, goal, `turn-${turn}`, goal, at)
  }
  expect(approvalRoomIds(h.db.sqlite, 'approval-1', 'run-worker')).toEqual([roomId, hidden].sort())
  // A run of the chat itself stays the chat's, and a deleted job shows nothing in its chat.
  expect(approvalRoomIds(h.db.sqlite, 'approval-2', 'run-chat')).toEqual([roomId])
  h.db.sqlite.prepare('UPDATE jobs SET deleted_at = ? WHERE id = ?').run('2026-12-23', topicId!)
  expect(approvalRoomIds(h.db.sqlite, 'approval-1', 'run-worker')).toEqual([hidden])
})

test('a topic that can’t be made (no such chat) leaves no run behind', async () => {
  h = await harness()
  const before = h.rows('SELECT id FROM orchestrations').length
  await expect(
    h.orch.create(create({ topic: { roomId: 'room-missing', title: 'Nowhere' } })),
  ).rejects.toMatchObject({ status: 404 })
  expect(h.rows('SELECT id FROM orchestrations')).toHaveLength(before)
  expect(h.rows("SELECT id FROM rooms WHERE id LIKE 'room-orc-%'")).toHaveLength(0)
})

test('a recipe run with a topic links the topic to the run', async () => {
  const w = await wfHarness()
  h = w
  const roomId = chat(w)
  const id = await start(w, definition([agent('a'), end()], [edge('a', 'done')]), {
    topic: { roomId, title: 'Recipe topic' },
  })
  const rows = topics(w, roomId)
  expect(rows).toHaveLength(1)
  expect(rows[0]).toMatchObject({ title: 'Recipe topic', recipe_kind: 'workflow', recipe_ref: id })
})

test('3.28.0: a run’s topic closes when the run ends, and a chat with a running topic refuses a second run', async () => {
  h = await harness()
  const roomId = chat(h)
  const made = await h.orch.create(create({ gatePolicy: 'none', topic: { roomId, title: 'One' } }))
  // The chat holds one running job: another run into it is refused, and makes nothing.
  await expect(h.orch.create(create({ topic: { roomId, title: 'Two' } }))).rejects.toMatchObject({
    status: 409,
    code: 'job_running',
  })
  expect(topics(h, roomId)).toHaveLength(1)
  await h.until(() => h!.orch.summary(made.orchestration.id).status === 'succeeded')
  const state = h.rows<{ state: string }>('SELECT state FROM jobs WHERE id = ?', made.topicId!)
  expect(state).toEqual([{ state: 'closed' }])
  // The chat is free again.
  const next = await h.orch.create(create({ topic: { roomId, title: 'Three' } }))
  expect(next.topicId).toBeDefined()
})
