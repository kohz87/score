import fc from 'fast-check'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { jobLimitFor } from '../../src/domain/exchanges/budget.ts'
import { exchangeHarness, type Harness } from './exchange-harness.ts'

// NT-6: the database keeps what a job has cost (0121), so a spend cap reads one row instead of every run of the job. It
// always says what adding everything up says.

let h: Harness
beforeEach(() => {
  h = exchangeHarness()
})
afterEach(() => h.close())

const JOBS = ['a', 'b']
const cost = fc.oneof(
  fc.constant(null),
  fc.constantFrom(0, 0.1, 0.2, 0.0042),
  fc.double({ min: 0, max: 50, noNaN: true }),
)
const step = fc.record({
  what: fc.constantFrom('add', 'attach', 'cost', 'cost', 'status', 'end', 'move', 'drop', 'accept'),
  turn: fc.nat(7),
  job: fc.constantFrom(...JOBS, null),
  cost,
  kind: fc.constantFrom(null, 'estimated', 'unknown'),
  status: fc.constantFrom('queued', 'running', 'waiting_for_approval', 'completed', 'failed'),
})

/** What `jobLimitFor` did before: every run of the job, read and added up. */
function fullSum(jobId: string) {
  const runs = 'FROM message_runs mr JOIN runs r ON r.id = mr.run_id WHERE mr.job_id = ?'
  const { usd, nanos } = h.db.sqlite
    .prepare(
      `SELECT TOTAL(r.cost_usd) AS usd, COALESCE(SUM(CAST(ROUND(r.cost_usd * 1e9) AS INTEGER)), 0) AS nanos ${runs}`,
    )
    .get(jobId) as { usd: number; nanos: number }
  const { n } = h.db.sqlite
    .prepare(
      `SELECT count(*) AS n ${runs} AND r.status != 'running' AND (r.cost_usd IS NULL OR r.cost_kind = 'unknown')
         AND COALESCE(r.ended_at, r.started_at) > COALESCE((SELECT cost_unknown_accepted_at FROM jobs WHERE id = mr.job_id), '')`,
    )
    .get(jobId) as { n: number }
  return { usd, nanos, unknown: n > 0 }
}

test('NT-6: the kept total and the kept unknown costs equal the full sum, whatever runs, costs and turns do', () => {
  const kinds = h.db.sqlite.prepare('SELECT sql FROM sqlite_master WHERE name = ?').get('runs') as {
    sql: string
  }
  expect(kinds.sql).toContain('cost_kind')
  fc.assert(
    fc.property(fc.array(step, { minLength: 1, maxLength: 60 }), (steps) => {
      h.close()
      h = exchangeHarness()
      const { sqlite } = h.db
      h.ask('lead', 'Talk it over.')
      const { id: root } = sqlite.prepare('SELECT id FROM messages').get() as { id: string }
      for (const id of JOBS)
        sqlite
          .prepare(
            `INSERT INTO jobs (id, room_id, title, session_scheme, spend_cap_usd, created_at, updated_at)
             VALUES (?, 'team', ?, 'job', 40, 'now', 'now')`,
          )
          .run(id, id)
      for (const { what, turn, job, cost, kind, status } of steps) {
        const [message, run] = [`t${turn}`, `r${turn}`]
        const now = h.tick()
        if (what === 'add')
          sqlite
            .prepare(
              `INSERT INTO message_runs (message_id, room_id, agent_id, chain_id, hop, turn_id, parent_message_id, input,
                 agents, created_at, job_id, state) VALUES (?, 'team', 'lead', ?, 1, ?, ?, 'x', '[]', ?, ?, 'completed')
               ON CONFLICT DO NOTHING`,
            )
            .run(message, root, message, root, now, job)
        if (what === 'attach') {
          sqlite
            .prepare(
              `INSERT INTO runs (id, profile, origin, status, started_at, updated_at, cost_usd, cost_kind)
               VALUES (?, 'lead', 'score', ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING`,
            )
            .run(run, status, now, now, cost, kind)
          sqlite
            .prepare('UPDATE message_runs SET run_id = ? WHERE message_id = ?')
            .run(run, message)
        }
        if (what === 'cost')
          sqlite
            .prepare('UPDATE runs SET cost_usd = ?, cost_kind = ? WHERE id = ?')
            .run(cost, kind, run)
        if (what === 'status')
          sqlite.prepare('UPDATE runs SET status = ? WHERE id = ?').run(status, run)
        if (what === 'end')
          sqlite
            .prepare("UPDATE runs SET status = 'completed', ended_at = ? WHERE id = ?")
            .run(now, run)
        if (what === 'move')
          sqlite
            .prepare('UPDATE message_runs SET job_id = ? WHERE message_id = ?')
            .run(job, message)
        if (what === 'drop')
          sqlite.prepare('DELETE FROM message_runs WHERE message_id = ?').run(message)
        if (what === 'accept')
          sqlite.prepare('UPDATE jobs SET cost_unknown_accepted_at = ? WHERE id = ?').run(now, job)
        for (const id of JOBS) {
          const full = fullSum(id)
          const kept = sqlite.prepare('SELECT spent_nanos AS nanos FROM jobs WHERE id = ?').get(id)
          expect(kept).toEqual({ nanos: full.nanos })
          expect(full.nanos / 1e9).toBeCloseTo(full.usd, 7)
          // One more turn is reserved at its estimate; amounts right at the cap may round either way.
          const limit = jobLimitFor(sqlite, id)
          if (full.unknown) expect(limit).toBe('cost_unknown')
          else if (full.usd > 40) expect(limit).toBe('spend_cap')
          else if (full.usd < 35) expect(limit).toBeNull()
        }
      }
    }),
    { numRuns: 120 },
  )
}, 60_000)

test('NT-6: the cap of a job with 20,000 turns reads none of their runs', () => {
  const { sqlite } = h.db
  h.ask('lead', 'Talk it over.')
  const plans = sqlite
    .prepare(
      `EXPLAIN QUERY PLAN SELECT spent_nanos, EXISTS (SELECT 1 FROM message_runs WHERE job_id = j.id
         AND cost_unknown_at > COALESCE(j.cost_unknown_accepted_at, '')) FROM jobs j WHERE id = ?`,
    )
    .all('x') as { detail: string }[]
  expect(plans.map((plan) => plan.detail).join('\n')).toContain('message_runs_cost_unknown')
  h.db.tx((tx) => {
    tx.prepare(
      `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 20000)
       INSERT INTO runs (id, profile, origin, status, started_at, ended_at, updated_at, cost_usd)
       SELECT 'big' || i, 'lead', 'score', 'completed', 'then', 'then', 'then', 0.001 FROM n`,
    ).run()
    tx.prepare(
      `INSERT INTO message_runs (message_id, run_id, room_id, agent_id, chain_id, hop, turn_id, parent_message_id, input,
         agents, created_at, job_id, state)
       SELECT 'm-' || r.id, r.id, 'team', 'lead', m.id, 1, 't-' || r.id, m.id, 'x', '[]', 'then', ?, 'completed'
       FROM runs r, messages m`,
    ).run(h.job())
    tx.prepare('UPDATE jobs SET spend_cap_usd = 100 WHERE id = ?').run(h.job())
  })
  expect(sqlite.prepare('SELECT spent_nanos AS n FROM jobs WHERE id = ?').get(h.job())).toEqual({
    n: 20_000 * 1_000_000,
  })
  const at = performance.now()
  for (let n = 0; n < 200; n++) expect(jobLimitFor(sqlite, h.job())).toBeNull()
  // Adding the runs up took 18 ms each time. Generous: this machine is shared.
  expect((performance.now() - at) / 200).toBeLessThan(5)
})
