import { expect, test } from 'vitest'
import { newHome, startFake } from './helpers.ts'

// What fake mode shows was counted at 9e5fbaf7, before its team moved from the made-up Hermes to Score (RT.R7-8). The same
// people, chats, messages, jobs, boards and pictures are there now; what differs is below with its reason.

const BEFORE = {
  ...{ agents_proj: 4, rooms: 5, jobs: 12, messages: 34, message_runs: 14, job_reads: 7 },
  ...{ exchanges: 2, exchange_actions: 13, boards: 2, board_items: 5, board_links: 3 },
  ...{ watch_frames: 4, review_comments: 2, room_pins: 1, job_sessions: 4 },
}
/** The month in Reports was made up at each reading; it is real runs now, a sixth of them with an approval. */
const RUNS_BEFORE = 14
const APPROVALS_BEFORE = 1

test('fake mode shows as much as before', async () => {
  const { rows, api, send } = await startFake(newHome(), { SCORE_FAKE_SPEED: '1' })
  // The agents and their chats are listed at the first reading.
  for (const url of ['/api/agents', '/api/rooms', '/api/team-room', '/api/now', '/api/reports'])
    await send('GET', url)
  const count = (table: string, where = '1') =>
    Number(rows(`SELECT count(*) AS n FROM ${table} WHERE ${where}`)[0]!['n'])
  expect(Object.fromEntries(Object.keys(BEFORE).map((table) => [table, count(table)]))).toEqual(
    BEFORE,
  )
  const history = "id LIKE 'seed!_history!_%' ESCAPE '!'"
  expect(count('runs', `NOT ${history}`)).toBe(RUNS_BEFORE)
  expect(count('approvals', `NOT run_${history}`)).toBe(APPROVALS_BEFORE)
  expect(count('runs', history)).toBeGreaterThan(200)

  const report = await api<{ byDay: unknown[]; byAgent: unknown[] }>(
    'GET',
    '/api/reports?range=30d',
  )
  expect([report.byDay.length, report.byAgent.length]).toEqual([30, 4])
  // The finished tasks of that month come from the port, which isn't asked for agents of Score.
  const { totals } = await api<{ totals: { tasksFinished: number } }>(
    'GET',
    '/api/reports?range=30d',
  )
  expect(totals.tasksFinished).toBeGreaterThan(50)
  const { items } = await api<{ items: { id: string; name: string; engine: string }[] }>(
    'GET',
    '/api/agents',
  )
  expect(items.map(({ id, engine }) => [id, engine]).sort()).toEqual(
    ['builder', 'designer', 'lead', 'reviewer'].map((id) => [id, 'score']),
  )
})
