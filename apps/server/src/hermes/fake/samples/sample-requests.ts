import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { insertApproval } from '../../../domain/approvals.ts'
import { approvalMessage } from '../../../domain/message-runs.ts'
import { insertRoom } from '../../../domain/rooms.ts'
import { iso } from '../team-seed-helpers.ts'
import { answer, ask, openTopic } from './sample-turns.ts'

// RT.U1-20: a chat of its own with more permission requests than fit on a page: some answered in every way there is, ten
// that wait.

export const REQUESTS_ROOM = 'Many requests'

type Ended = Partial<Parameters<typeof insertApproval>[1]>
const answered = (choice: 'once' | 'deny', by: 'you' | 'guardian', at: string): Ended => ({
  phase: 'decided',
  status: choice === 'deny' ? 'denied' : 'approved',
  decision_choice: choice,
  decision_by: by,
  decided_at: at,
})

const WAITING = [
  'pnpm --filter @score/web add ws@8 --save-exact',
  'pnpm test api/events',
  `node scripts/import.mjs \\\n${['orders', 'refunds', 'stops', 'trips', 'agents', 'costs', 'events', 'files'].map((name) => `  --table ${name} --from backup/2026-12-22/${name}.csv`).join(' \\\n')}\n\necho "done"`,
  'git push origin feed-cursor',
  'rm -rf dist',
  'curl -s http://localhost:5173/health',
  'pnpm build',
  "sqlite3 dev.db \"DELETE FROM events WHERE created_at < date('now', '-30 days') AND kind = 'heartbeat'\"",
  'docker compose restart web',
  'pnpm --filter @score/server migrate',
]

export function seedRequests(sqlite: DatabaseSync, nowMs: number): void {
  const roomId = randomUUID()
  const start = nowMs - 40 * 60_000
  insertRoom(
    sqlite,
    {
      id: roomId,
      name: REQUESTS_ROOM,
      kind: 'room',
      leadAgentId: 'lead',
      members: ['lead', 'builder', 'reviewer', 'designer'],
      role: 'team',
    },
    iso(start - 60_000),
  )
  const topic = openTopic(sqlite, roomId, 'requests', 'The feed, start to finish', start)
  let count = 0
  const request = (
    runId: string,
    profile: string,
    command: string,
    ended?: (at: string) => Ended,
  ) => {
    const at = iso((topic.clock += 20_000))
    count += 1
    const id = insertApproval(sqlite, {
      origin: 'score-run',
      stage: 'human',
      target_kind: 'run_request',
      visible: 1,
      profile,
      session_key: runId,
      run_id: runId,
      request_id: `sample-request-${count}`,
      description: 'May I run this?\nThe next step of the feed needs it.',
      command,
      created_at: at,
      ...ended?.(at),
    })
    approvalMessage(sqlite, id, at)
  }

  const first = answer(
    sqlite,
    topic,
    'builder',
    'Get the feed ready for tomorrow.',
    'The feed runs on my side. Some steps were not allowed, so the old data is still there.',
  )
  request(first, 'builder', 'pnpm install', (at) => answered('once', 'you', at))
  for (const command of ['rm -rf data/old', 'git push --force origin main', 'dropdb feed_dev'])
    request(first, 'builder', command, (at) => answered('deny', 'you', at))
  request(first, 'builder', 'pnpm lint', (at) => answered('once', 'you', at))
  answer(
    sqlite,
    topic,
    'reviewer',
    'And the checks?',
    'They pass, but one of them never got its answer.',
  )
  request(first, 'reviewer', 'pnpm e2e --update-snapshots', () => ({
    phase: 'expired',
    status: 'expired',
  }))

  const { runId } = ask(
    sqlite,
    topic,
    'builder',
    'Then do the rest, and ask me before each step.',
    {
      status: 'waiting_for_approval',
    },
  )
  for (const command of WAITING) request(runId, 'builder', command)
}
