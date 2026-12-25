import { ORCH_ACKNOWLEDGEMENT_TEXT, type OrchestrationCreate } from '@score/contract'
import { join } from 'node:path'
import { deriveAgentStatusEvents } from '../../src/domain/agent-status.ts'
import { deriveBriefEvents } from '../../src/domain/briefs.ts'
import { deriveTaskEvents } from '../../src/domain/tasks.ts'
import { Orchestrator, type OrchestratorOptions } from '../../src/domain/orchestration/executor.ts'
import { GlobalFenceStore } from '../../src/domain/orchestration/fence.ts'
import { ExecutionJournal } from '../../src/domain/orchestration/journal.ts'
import type { EnginePort, ScoreEngine } from '../../src/engines/registry.ts'
import { createIngest, type Ingest } from '../../src/hub/ingest.ts'
import { McpAccessStore } from '../../src/mcp/access.ts'
import { FakeScheduler } from '../helpers/fake-scheduler.ts'
import { leadPlayer, type LeadOptions } from '../helpers/scripted-lead.ts'
import { scoreTeam } from '../helpers/score-team.ts'
import { openMigrated, tempDir } from './harness-db.ts'
import type { ScoreDb } from '../../src/db/index.ts'

export interface Harness {
  dir: string
  db: ScoreDb
  ingest: Ingest
  port: EnginePort
  /** Where the attempts go. */
  engine: ScoreEngine
  /** What the made-up models do from here on; `by` is the executor whose tools a lead calls. */
  leadWith(options: LeadOptions, by?: Orchestrator): void
  scheduler: FakeScheduler
  orch: Orchestrator
  fence: GlobalFenceStore
  journal: ExecutionJournal
  access: McpAccessStore
  journalDir: string
  /** Advances virtual time and lets the executor work until `done()` (or the budget is spent). */
  until(done: () => boolean, maxMs?: number): Promise<void>
  /** Lets everything that is ready run. */
  settle(ms?: number): Promise<void>
  create(overrides?: Partial<OrchestrationCreate>): Promise<string>
  close(): Promise<void>
  /** Errors the executor reported (it never throws into the caller). */
  errors: unknown[]
  rows<T = Record<string, unknown>>(sql: string, ...args: (string | number)[]): T[]
}

export const create = (overrides: Partial<OrchestrationCreate> = {}): OrchestrationCreate => ({
  goal: 'Write the release notes',
  leadAgentId: 'lead',
  allowedAgents: ['builder', 'reviewer'],
  gatePolicy: 'none',
  maxSteps: 12,
  maxLeadTurns: 20,
  maxConcurrentSteps: 2,
  leadTurnEstimateUsd: 0.25,
  stepEstimateUsd: 0.5,
  acknowledgement: { text: ORCH_ACKNOWLEDGEMENT_TEXT },
  advisorMode: 'on_call',
  ...overrides,
})

export async function harness(
  options: {
    lead?: LeadOptions
    orchestrator?: Partial<OrchestratorOptions>
    journalDir?: string
    reply?: (req: { agentId: string; input: string }) => string
    dir?: string
    scope?: string
    /** Another team than Score's own. */
    team?: (parts: { db: ScoreDb; ingest: Ingest; scheduler: FakeScheduler }) => {
      port: EnginePort
      engine: ScoreEngine
    }
  } = {},
): Promise<Harness> {
  const tmp = options.dir ? { dir: options.dir, cleanup: () => undefined } : tempDir('orc-')
  const dir = tmp.dir
  const db = openMigrated(dir)
  const scheduler = new FakeScheduler()
  const clock = () => scheduler.now()
  const ingest = createIngest(db, {
    clock,
    deriveEvents: (sqlite, drafts, context) => [
      ...deriveTaskEvents(sqlite, drafts, context),
      ...deriveBriefEvents(sqlite, drafts, context),
      ...deriveAgentStatusEvents(sqlite, drafts, context),
    ],
  })
  let play = leadPlayer(() => orch, options.lead)
  const parts = { db, ingest, scheduler }
  const { port, engine } = (options.team ?? scoreTeam)({
    ...parts,
    reply: options.reply ?? (() => 'The step is done.'),
    play: (turn) => play(turn),
  })
  await port.start(ingest)
  const journalDir = options.journalDir ?? join(dir, 'journal')
  const journal = new ExecutionJournal(journalDir, options.scope ?? 'test-home', clock)
  const fence = new GlobalFenceStore(db, journal, clock)
  fence.startupCheck()
  const access = new McpAccessStore(db, clock)
  const errors: unknown[] = []
  const orch = new Orchestrator({
    db,
    ingest,
    port,
    access,
    fence,
    clock,
    retryMs: 1000,
    onError: (error) => errors.push(error),
    ...options.orchestrator,
  })
  await orch.start()
  const self: Harness = {
    dir,
    db,
    ingest,
    port,
    engine,
    leadWith: (lead, by = orch) => void (play = leadPlayer(() => by, lead)),
    scheduler,
    orch,
    fence,
    journal,
    access,
    journalDir,
    errors,
    async settle(ms = 300) {
      await scheduler.advance(ms)
      // Time for a lead to make the few calls of its turn.
      for (let i = 0; i < 6; i++) await new Promise((resolve) => setImmediate(resolve))
      await ingest.flushListeners()
      await ingest.drain()
      // Stands in for the executor's periodic sweep (a real timer in production).
      orch.kick()
      // A held start keeps the executor busy on purpose; do not wait for it forever.
      await Promise.race([orch.idle(), new Promise<void>((resolve) => setTimeout(resolve, 30))])
    },
    async until(done, maxMs = 120_000) {
      for (let spent = 0; spent < maxMs; spent += 300) {
        if (done()) return
        await self.settle(300)
      }
      if (!done()) throw new Error('Condition not reached')
    },
    async create(overrides) {
      const created = await orch.create(create(overrides))
      return created.orchestration.id
    },
    async close() {
      await orch.close()
      await port.stop()
      await ingest.close()
      db.close()
      tmp.cleanup()
    },
    rows(sql, ...args) {
      return db.sqlite.prepare(sql).all(...args) as never
    },
  }
  return self
}

import { completeRunMessage } from '../../src/domain/message-runs.ts'
import { runDraft } from '../../src/domain/engine/run-records.ts'
import { recordRunResult } from '../../src/domain/workflows/verdict.ts'

/**
 * From here on a Stop is taken, but nothing proves that the work has ended, as with a program that may go on alone: the
 * run says `cancelled` and `unconfirmed`. Score's own Stop does prove it, so a test of the rules for the other kind asks here.
 */
export function stopWithoutProof(h: Harness): void {
  const stop = h.engine.stopRun.bind(h.engine)
  const { sqlite } = h.db
  h.engine.stopRun = async (req) => {
    const id = `unproven-${req.runId}`
    // While it stops a command of it counts as open, so nobody reads a proof in between.
    sqlite
      .prepare(
        `INSERT INTO score_sandboxes (id, run_id, agent_id, kind, created_at)
         VALUES (?, ?, ?, 'local', ?) ON CONFLICT (id) DO NOTHING`,
      )
      .run(id, req.runId, req.agentId, new Date(h.scheduler.now()).toISOString())
    await stop(req)
    h.db.tx(() => {
      sqlite
        .prepare(
          "UPDATE runs SET terminal_source = 'unconfirmed' WHERE id = ? AND status = 'cancelled'",
        )
        .run(req.runId)
      sqlite.prepare('DELETE FROM score_sandboxes WHERE id = ?').run(id)
    })
    return 'stopped'
  }
}

/** Ends a run with the given terminal status behind the engine's back. A cut one ends without proof that its work has. */
export async function endRun(
  h: Harness,
  runId: string,
  status: 'failed' | 'completed' | 'cancelled' | 'interrupted',
  output = 'done',
): Promise<void> {
  await h.ingest.submit({
    source: 'test',
    identity: `end:${runId}:${status}`,
    apply: ({ sqlite, now }) => {
      sqlite
        .prepare(
          'UPDATE runs SET status = ?, ended_at = ?, output = ?, error = ?, cost_usd = COALESCE(cost_usd, 0.01), updated_at = ?, terminal_source = ? WHERE id = ?',
        )
        .run(
          ...[status, now, output, status === 'failed' ? 'boom' : null, now],
          status === 'cancelled' || status === 'interrupted' ? 'unconfirmed' : null,
          runId,
        )
      if (status === 'completed' || status === 'failed') recordRunResult(sqlite, runId, output, now)
      return [
        runDraft(sqlite, runId),
        ...completeRunMessage(sqlite, runId, now, { output, status }),
      ]
    },
  })
}

export const attemptOf = (h: Harness, id: string, kind: 'lead' | 'step', stepId?: string) =>
  h.orch
    .snapshot(id)
    .orchestration.attempts.filter(
      (a) => a.kind === kind && (stepId === undefined || a.stepId === stepId),
    )
