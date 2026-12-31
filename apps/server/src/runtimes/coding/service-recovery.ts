import { CODING_RUNTIMES_SQL } from '../../engines/engine-of.ts'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { endLeftProgramTools } from '../../domain/open-tools.ts'
import { closeRunQuestions } from '../../domain/questions.ts'
import { endLeftWork } from './long-work/work-store.ts'
import { CodingRuntimeCompaction } from './service-compact.ts'
import { IntentPayload, KIND, ProcessRow, TERMINAL_NOTE, UNRESOLVED_NOTE } from './service-types.ts'
import { getCodingAgent } from './store.ts'
import { newTranslation } from './translate.ts'

export class CodingRuntime extends CodingRuntimeCompaction {
  /** Turns that only waited for an answer when Score ended. */
  private waited: string[] = []

  /** Once turns may be started: those go on asking, each in its own chat. */
  async goOn(): Promise<void> {
    for (const runId of this.waited.splice(0)) if (!this.closed) await this.askAgain(runId)
  }

  async recover(): Promise<number> {
    const { db } = this.deps
    this.search.recover()
    await this.deps.boxes?.cleanUp().catch((error: unknown) => this.deps.onError?.(error))
    await this.commitPendingTerminals()
    // Children can outlive a crashed Score: stop what is left of each recorded group before admitting anything. A
    // record goes only when the group is proven gone; otherwise it stays (the agent takes no new turn), the run says
    // so, and Score keeps trying in the background.
    const records = db.sqlite
      .prepare('SELECT * FROM coding_processes')
      .all()
      .map((row) => ProcessRow.parse(row))
    const unresolved = new Set<string>()
    // Supervised units first (journal <-> database <-> units <-> receipts, design §6b): each unsettled launch is
    // stopped and proven ended; one that may have executed and can't be proven is held, like an unresolved group.
    const unit = this.deps.unit
    const recovered = unit ? await unit.recover() : null // reports nothing (and signals nothing) while frozen
    if (recovered) {
      if (recovered.unreadable) this.deps.onError?.(new Error(recovered.unreadable))
      if (recovered.orphans.length > 0) this.deps.onOrphans?.(recovered.orphans)
      for (const launch of recovered.launches)
        if (!launch.ended) {
          unresolved.add(launch.runId)
          void unit!.reap(launch.launchId, this.deps.reapRetryMs)
        }
    }
    for (const record of records) {
      if (!this.ownsRow(record.run_id)) continue
      const outcome = await this.stopGroup(record)
      if (outcome === 'gone') this.forgetProcess(record.run_id)
      else {
        unresolved.add(record.run_id)
        db.sqlite
          .prepare('UPDATE coding_processes SET unresolved = 1, unobservable = ? WHERE run_id = ?')
          .run(outcome === 'unobservable' ? 1 : 0, record.run_id)
        void this.reapInBackground(record.run_id)
      }
    }
    const rows = z
      .array(z.object({ id: z.string(), profile: z.string() }))
      .parse(
        db.sqlite
          .prepare(
            `SELECT id, profile FROM runs WHERE runtime IN ${CODING_RUNTIMES_SQL} AND status IN ('queued','running','waiting_for_approval')`,
          )
          .all(),
      )
    const waited: string[] = []
    for (const row of rows) {
      if (!unresolved.has(row.id) && this.waitedAtCard(row.id)) {
        waited.push(row.id)
        continue
      }
      const turn = db.sqlite
        .prepare('SELECT job_id FROM message_runs WHERE run_id = ?')
        .get(row.id) as { job_id: string } | undefined
      await this.finish(newTranslation(row.id, row.profile, turn?.job_id ?? null), {
        status: 'interrupted',
        error: unresolved.has(row.id)
          ? `${TERMINAL_NOTE.interrupted} ${UNRESOLVED_NOTE}`
          : TERMINAL_NOTE.interrupted,
        costKind: 'unknown',
        ...(unresolved.has(row.id) ? { group: 'unconfirmed' as const } : {}),
      })
    }
    db.tx((sqlite) => endLeftProgramTools(sqlite, new Date().toISOString()))
    await this.deps.ingest.submit({
      ...{ source: 'running', identity: `left:${randomUUID()}` },
      apply: ({ sqlite }) => endLeftWork(sqlite),
    })
    // Launches whose end is proven but whose run was already terminal (a crash between the result and `settled`).
    if (recovered && unit)
      for (const launch of recovered.launches)
        if (launch.ended)
          await unit
            .settleRun(launch.runId, 'interrupted')
            .catch((e: unknown) => this.deps.onError?.(e))
    // Anything still pending belongs to a run that is terminal now (or was interrupted just above).
    db.sqlite
      .prepare(
        "DELETE FROM coding_pending_terminals WHERE run_id IN (SELECT id FROM runs WHERE status NOT IN ('queued','running','waiting_for_approval'))",
      )
      .run()
    // A removal that a crash cut off before its files were gone.
    if ((this.deps.frozen?.() ?? null) === null)
      for (const { id } of db.sqlite
        .prepare('SELECT id FROM coding_agents WHERE removed_at IS NOT NULL')
        .all() as { id: string }[])
        this.forgetFolder(id)
    this.waited = waited
    return rows.length
  }

  /** Whether the turn only waited for the person's answer about its version (LW-2): it asked something and nothing was started. */
  private waitedAtCard(runId: string): boolean {
    return (
      this.deps.db.sqlite
        .prepare(
          `SELECT 1 FROM runs r JOIN command_intents i ON i.idempotency_key = r.score_turn_id
           JOIN coding_agents a ON a.id = r.profile AND a.removed_at IS NULL
           WHERE r.id = ?1 AND r.status = 'queued' AND i.kind = '${KIND}' AND i.owner IS NULL
             AND EXISTS (SELECT 1 FROM agent_questions WHERE run_id = ?1)
             AND NOT EXISTS (SELECT 1 FROM coding_launches WHERE run_id = ?1)`,
        )
        .get(runId) !== undefined
    )
  }

  /** The same turn once more from its place in the line. The old card goes: what it says may not hold any more. */
  private async askAgain(runId: string): Promise<void> {
    const { sqlite } = this.deps.db
    const { payload, turnId } = z.object({ payload: z.string(), turnId: z.string() }).parse(
      sqlite
        .prepare(
          `SELECT i.payload, r.score_turn_id AS turnId FROM runs r
           JOIN command_intents i ON i.idempotency_key = r.score_turn_id WHERE r.id = ?`,
        )
        .get(runId),
    )
    const { agentId, input, model, effort } = IntentPayload.parse(JSON.parse(payload))
    await this.deps.ingest.submit({
      ...{ source: `coding:${agentId}`, identity: `again:${runId}:${randomUUID()}` },
      apply: ({ sqlite: tx, now }) => closeRunQuestions(tx, runId, now),
    })
    const agent = getCodingAgent(sqlite, agentId)
    if (!agent) return
    this.takeUp(
      agent,
      { runId, turnId, ...(effort ? { effort } : {}) },
      { job: this.jobOf(turnId), input, model },
    )
  }

  /** Server shutdown: stop the children and record the turns as interrupted. */
  async close(): Promise<void> {
    this.closed = true
    const entries = [...this.active.values()]
    for (const entry of entries) this.requestStop(entry, 'shutdown')
    this.closeAsks()
    const others = [this.signIn.close(), this.search.close()]
    await Promise.allSettled([...this.queues.values()])
    for (const wake of [...this.wakers]) wake()
    await this.deps.unit?.close()
    await Promise.all(others)
    await Promise.allSettled([...this.reapers.values(), ...this.deliveries.values()])
  }
  get isClosed(): boolean {
    return this.closed
  }
}
