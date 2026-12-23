import type { AppPatch } from '@score/contract'
import { createRenewal, renewersOf } from '../../src/apps/refresh.ts'
import { lastRefresh, renewedApp } from '../../src/apps/store.ts'
import {
  attachRunMessage,
  completeRunMessage,
  MessageRunSchema,
} from '../../src/domain/message-runs.ts'
import { getJob } from '../../src/domain/repeating/store.ts'
import { repeatingRunner } from '../../src/domain/repeating-runner.ts'
import { setTeamPaused } from '../../src/domain/team-pause.ts'
import { startQueued } from '../../src/domain/work/queue.ts'
import { ownWork } from '../../src/engines/own-work.ts'
import { McpAccessStore } from '../../src/mcp/access.ts'
import { desk, START } from './helpers.ts'

export const MIN = 60_000
export const MONDAYS = { schedule: '0 8 * * 1', timezone: 'UTC' }
export const HOURLY = { schedule: 'every 1h', timezone: 'UTC' }
export const iso = (ms: number) => new Date(ms).toISOString()

/** The desk of `helpers.ts` with refreshes, the tick of repeating jobs and the way in of Workflows, on one clock. */
export function refreshDesk() {
  const held: { why: string | null } = { why: null }
  let dispatched = 0
  const dispatch = () => void (dispatched += 1)
  const base = desk({ renewal: createRenewal({ frozen: () => held.why, dispatch }) })
  const { db, ingest, clock, apps } = base
  db.sqlite.exec("UPDATE rooms SET routing = 'exchanges'")
  const access = new McpAccessStore(db, () => clock.now)
  for (const id of ['builder', 'designer']) access.patch(id, { enabled: true, writesEnabled: true })
  const errors: string[] = []
  const runner = repeatingRunner({
    ...{ db, ingest, dispatch, clock: () => clock.now, onError: (text) => errors.push(text) },
    orchestrator: { createWorkflowRun: () => Promise.reject(new Error('no workflows here')) },
    port: {
      ...{ engines: {} as never, readRoutineOutputs: async () => [] },
      executionHold: () => held.why,
    },
  })
  const workflows = ownWork({
    ...{ db, ingest, wake: () => {}, clock: () => clock.now, engineOf: () => 'score' },
    guarded: { executionHold: () => held.why } as never,
    source: {} as never,
  })
  let count = 0
  const rows = (sql: string, ...args: string[]) => db.sqlite.prepare(sql).all(...args)
  const made = {
    ...{ ...base, held, access, errors, workflows },
    dispatched: () => dispatched,
    /** What the server does every half minute, and what waits for a chat that this freed. */
    async tick() {
      await runner.tick()
      const options = { hold: held.why }
      db.tx((sqlite) => startQueued(sqlite, 'standup', iso(clock.now), options))
    },
    async make(refresh?: AppPatch['refresh'], name = 'costs') {
      const { id } = await apps.create(base.put(`${name}.html`, `<p>${name}</p>`))
      if (refresh !== undefined) await apps.change(id, { refresh })
      return id
    },
    choose: (id: string, refresh: AppPatch['refresh']) => apps.change(id, { refresh }),
    job(id: string) {
      const { refresh } = renewedApp(db.sqlite, id)
      return typeof refresh === 'object' && 'job' in refresh ? refresh.job : null
    },
    jobView: (id: string) => getJob(db.sqlite, id),
    renewers: (id: string) => renewersOf(db.sqlite, renewedApp(db.sqlite, id)),
    last: (id: string) => lastRefresh(db.sqlite, id),
    /** Every turn there is, in the order they were reserved. */
    turns: () =>
      rows(
        'SELECT turn_id, state, room_id, agent_id, input, chain_id FROM message_runs ORDER BY rowid',
      ) as unknown as {
        turn_id: string
        state: string
        room_id: string
        agent_id: string
        input: string
        chain_id: string
      }[],
    fires: (jobId: string) =>
      rows(
        'SELECT outcome, reason, message_id FROM score_fires WHERE repeating_id = ? ORDER BY due_at',
        jobId,
      ) as unknown as { outcome: string; reason: string | null; message_id: string | null }[],
    /** The oldest turn that waits begins. */
    begin(): string | null {
      const row = db.sqlite
        .prepare("SELECT * FROM message_runs WHERE state = 'pending' ORDER BY rowid LIMIT 1")
        .get()
      if (!row) return null
      const { turn_id, agent_id } = MessageRunSchema.parse(row)
      const runId = `run-${++count}`
      const at = iso(clock.now)
      db.sqlite
        .prepare(
          "INSERT INTO runs (id, profile, origin, status, started_at, updated_at, cost_usd) VALUES (?, ?, 'score', 'running', ?, ?, 0)",
        )
        .run(runId, agent_id, at, at)
      attachRunMessage(db.sqlite, turn_id, runId, at)
      return runId
    },
    end(runId: string, output = 'Done.', status: 'completed' | 'failed' = 'completed') {
      const at = iso(clock.now)
      db.sqlite
        .prepare('UPDATE runs SET status = ?, updated_at = ?, ended_at = ? WHERE id = ?')
        .run(status, at, at, runId)
      completeRunMessage(db.sqlite, runId, at, { output, status, reply: output })
    },
    /** One whole turn. */
    turn(output?: string, status?: 'completed' | 'failed') {
      made.end(made.begin()!, output, status)
    },
    pause: (paused: boolean) => setTeamPaused(db.sqlite, paused ? iso(START) : null),
  }
  return made
}
export type RefreshDesk = ReturnType<typeof refreshDesk>
