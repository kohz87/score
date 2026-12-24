import type { DatabaseSync } from 'node:sqlite'
import { insertApproval } from '../domain/approvals.ts'
import { TEAM_MODEL } from './example-agents.ts'
import { fakeReportHistory } from './report-history.ts'

const DAY = 86_400_000

/**
 * A month of finished runs and answered requests before today, as rows of Score's own, so that Reports has something to
 * show. Today has what the other seeds and the person do.
 */
export function seedHistory(
  sqlite: DatabaseSync,
  agentIds: readonly string[],
  nowMs: number,
): void {
  const today = Math.floor(nowMs / DAY) * DAY
  const { runs, approvals, spendPerDay } = fakeReportHistory(nowMs, [...agentIds])
  const past = runs.filter(({ endedAt }) => endedAt !== null && Date.parse(endedAt) < today)
  const dayOf = (run: (typeof past)[number]) => `${run.agentId} ${run.startedAt.slice(0, 10)}`
  const perDay = Map.groupBy(past, dayOf)
  const insert = sqlite.prepare(
    `INSERT INTO runs (id, profile, origin, runtime, status, model, started_at, ended_at, updated_at, input_tokens,
       output_tokens, cost_usd, cost_kind)
     VALUES (?1, ?2, 'score', 'score', 'completed', ?3, ?4, ?5, ?5, ?6, ?7, ?8, 'estimated')`,
  )
  past.forEach((run, n) => {
    const usd = (spendPerDay[run.agentId] ?? 0) / perDay.get(dayOf(run))!.length
    insert.run(
      ...[`seed_history_${n}`, run.agentId, TEAM_MODEL, run.startedAt, run.endedAt],
      ...[1000 + ((n * 137) % 4000), 200 + ((n * 41) % 600), Math.round(usd * 10_000) / 10_000],
    )
  })
  for (const [n, one] of approvals.entries()) {
    if (one.decidedAt === null || Date.parse(one.decidedAt) >= today) continue
    const denied = one.status === 'denied'
    const id = insertApproval(sqlite, {
      ...{ id: `seed_history_ask_${n}`, origin: 'score-run', stage: 'human', visible: 1 },
      ...{ target_kind: 'run_request', profile: one.agentId, session_key: `seed_history_${n}` },
      ...{ request_id: `seed-history-${n}`, command: 'pnpm install' },
      ...{ description: 'May I install what the project needs?', created_at: one.createdAt },
    })
    sqlite
      .prepare(
        `UPDATE approvals SET phase = 'decided', status = ?, decision_choice = ?, decision_by = 'you', decided_at = ?,
           updated_at = ? WHERE id = ?`,
      )
      .run(one.status, denied ? 'deny' : 'once', one.decidedAt, one.decidedAt, id)
  }
}
