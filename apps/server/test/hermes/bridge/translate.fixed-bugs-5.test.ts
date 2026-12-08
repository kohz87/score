import { afterEach, beforeEach, expect, test } from 'vitest'
import { event, setup } from './helpers.ts'

// Fixed bug (cc12ba8d, 2.3.1 review): every deleted session id is read on its own, so a long sweep (past the old
// 500-id cap) or ids of odd types no longer hide the ones Score knows, and a repeated id counts once.
let server: ReturnType<typeof setup>
beforeEach(() => {
  server = setup()
})
afterEach(async () => {
  await server.close()
})

test('a sweep of 700 unrelated ids and odd values still moves the room whose session is in it', async () => {
  const at = '2026-10-26T00:00:00.000Z'
  server.db.sqlite
    .prepare(
      `INSERT INTO rooms (id, name, kind, lead_agent_id, members, created_at, updated_at)
       VALUES ('r1', 'one', 'room', 'lead', '["lead","builder"]', ?, ?)`,
    )
    .run(at, at)
  const token = await server.token()
  const noise: unknown[] = Array.from({ length: 700 }, (_, index) => `cli-${index}`)
  const ids = [
    ...noise,
    42,
    null,
    { id: 'x' },
    'with space',
    'score-r1-builder',
    'score-r1-builder',
  ]
  const response = await server.send(token, [
    event(1, 'on_session_delete', { reason: 'empty_sweep', deleted_ids: ids, profile: 'builder' }),
  ])
  expect(response.statusCode).toBe(200)
  expect(
    server.db.sqlite
      .prepare('SELECT retired_session_id, successor_session_id FROM session_successors')
      .all(),
  ).toEqual([
    { retired_session_id: 'score-r1-builder', successor_session_id: 'score-r1-builder~2' },
  ])
})
