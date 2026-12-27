import { isCodingRuntime, isHermesRuntime } from '../../engines/engine-of.ts'
import { z } from 'zod'
import { rowsOf } from '../../db/row-by-row.ts'
import { HttpError } from '../../errors.ts'
import { runApart, touch, type Ctx } from './ctx.ts'
import {
  codingProofIn,
  endingOf,
  isCodingStep,
  isEvidence,
  isOver,
  readRunFacts,
} from './executor-run-facts.ts'
import { refuseAttempt } from './ops.ts'
import { AttemptRowSchema, type AttemptRow } from './store.ts'
import { LONG_MS, mayStillWork, runHead, type RunHead } from './unreadable-runs.ts'

import type { OrchestratorRuntime } from './executor-runtime.ts'

/** Only what a Stop needs: columns that can always be read, so that no attempt holds up the Stops of others. */
const OwedSchema = AttemptRowSchema.pick({
  id: true,
  orchestration_id: true,
  agent_id: true,
  run_id: true,
  runtime: true,
})
type Owed = z.infer<typeof OwedSchema>

/**
 * INVARIANT: a run that was asked to stop ends, or waits for the person with an answer that is taken, whatever fails, wherever.
 * Two ways lead to `endAnyway`, and no third thing can keep it from there: `cantRead`, where every failure of one run ends
 * up, and the clock, for a failure that nobody saw or that never says a word.
 */
export const stopMethods = {
  /** Its Stop is long ago: whatever holds it is no longer waited for. By the stored time, so a restart begins nothing anew. */
  stopsLong(this: OrchestratorRuntime, ctx: Ctx, head: RunHead): boolean {
    const took = Date.parse(ctx.now) - Date.parse(head.stop_requested_at ?? '')
    // A time that can't be read is long ago.
    return head.status === 'stopping' && !(took < LONG_MS)
  },

  /** The end of a stopping run that doesn't come in the ordinary way. By single columns, and the ordinary way first. */
  endAnyway(this: OrchestratorRuntime, ctx: Ctx, orchId: string): boolean {
    const { sqlite, now } = ctx
    const head = runHead(sqlite, orchId)
    if (head?.status !== 'stopping') return false
    this.noteEnds(ctx, orchId, this.stopsLong(ctx, head))
    const ended = runApart(ctx, () => this.endStopped(ctx, orchId))
    if (ended.ok) return ended.value
    if (mayStillWork(sqlite, orchId)) return false
    sqlite
      .prepare(
        "UPDATE orchestrations SET status = 'stopped', ended_at = ?, end_reason = COALESCE(end_reason, 'stopped by the person') WHERE id = ?",
      )
      .run(now, orchId)
    touch(ctx, orchId)
    return true
  },

  /**
   * What became of each attempt of a stopping run: in the ordinary way, with its result, or when that fails nothing but that it
   * ended, by the same proof. What ended without proof, and after `long` also what never said that it ended, is the person's to
   * answer for (`abandonAttempts`); its proof still counts when it comes.
   */
  noteEnds(this: OrchestratorRuntime, ctx: Ctx, orchId: string, long: boolean): void {
    const { sqlite, now } = ctx
    const attempts = rowsOf(
      sqlite.prepare(
        `SELECT * FROM orc_attempts WHERE orchestration_id = ? AND abandoned_at IS NULL
           AND (state IN ('send_started', 'running', 'unknown') OR state = 'created' AND suspended = 0)`,
      ),
      orchId,
    ) as unknown as AttemptRow[]
    const stateOf = sqlite.prepare('SELECT state FROM orc_attempts WHERE id = ?')
    for (const attempt of attempts) {
      if (attempt.state === 'created') {
        refuseAttempt(sqlite, attempt, 'not dispatched: stopped', now)
        continue
      }
      runApart(ctx, () => {
        const seen = attempt.run_id && this.observed(sqlite, AttemptRowSchema.parse(attempt))
        if (seen) this.reconcileOne(ctx, seen)
      })
      const { state } = stateOf.get(attempt.id) as Pick<AttemptRow, 'state'>
      if (state !== 'running' && state !== 'unknown' && state !== 'send_started') continue
      const run = attempt.run_id ? readRunFacts(sqlite, attempt.run_id) : undefined
      const proven =
        run &&
        isOver(run) &&
        (isCodingStep(attempt) ? codingProofIn(sqlite, attempt) : isEvidence(run))
      const silent = attempt.run_id === null || (run && !isOver(run))
      if (proven)
        sqlite
          .prepare(
            `UPDATE orc_attempts SET state = 'terminated', evidence = ?, terminated_at = ?, unknown_reason = NULL,
               settled = 1, reserved_usd = 0, updated_at = ? WHERE id = ?`,
          )
          .run(endingOf(run), run.ended_at ?? now, now, attempt.id)
      else if (state !== 'unknown' && (!silent || long))
        sqlite
          .prepare(
            "UPDATE orc_attempts SET state = 'unknown', unknown_reason = ?, updated_at = ? WHERE id = ?",
          )
          .run(silent ? 'stop_unanswered' : `run_${run?.status ?? 'missing'}`, now, attempt.id)
    }
  },

  /** Delivers owed Stops until Hermes acknowledges. Abandoned attempts keep theirs. */
  async serviceStops(this: OrchestratorRuntime): Promise<boolean> {
    // Frozen: whose runs these handles name can't be told, so a Hermes Stop is not delivered (decision 71). A coding run
    // this process launched and is connected to is provably its own, and a Stop only ends work (decision 74): the coding
    // runtime answers those and refuses (`execution_frozen`) a recovered or inherited run, which then waits for the reset.
    const frozen = this.options.fence.executionFrozen() !== null
    const owedAll = this.db.read((sqlite) =>
      z
        .array(OwedSchema)
        .parse(
          sqlite
            .prepare(
              `SELECT ${Object.keys(OwedSchema.shape).join(', ')} FROM orc_attempts WHERE stop_requested_at IS NOT NULL AND stop_acknowledged_at IS NULL AND run_id IS NOT NULL AND state IN ('send_started', 'running', 'unknown', 'abandoned') AND unknown_reason IS NOT 'history_reset'`,
            )
            .all(),
        ),
    )
    const owed = frozen ? owedAll.filter((attempt) => isCodingRuntime(attempt.runtime)) : owedAll
    for (const attempt of owed) {
      if (this.closed || this.stopJobs.has(attempt.id)) continue
      const last = this.stopTried.get(attempt.id)
      if (last !== undefined && this.nowMs() < last.at + last.delay) continue
      const job = this.deliverStop(attempt, frozen)
        .catch((error: unknown) => {
          this.err(error)
          return false
        })
        .then((acknowledged) => {
          this.stopJobs.delete(attempt.id)
          // An acknowledgement frees the attempt's slot, so the executor looks again; a retry wakes itself at its time.
          if (acknowledged) this.kick()
        })
      this.stopJobs.set(attempt.id, job)
    }
    // Nothing here is awaited: a slow or hung Stop never holds the pump (design §9). A finished job kicks it again.
    return false
  },

  /** One tracked Stop delivery for one attempt. Retries are paced by an exponential back-off per attempt. */
  async deliverStop(this: OrchestratorRuntime, attempt: Owed, frozen: boolean): Promise<boolean> {
    const fails = this.stopTried.get(attempt.id)?.fails ?? 0
    const retry = () => {
      const delay = Math.min(this.retryMs * 2 ** fails, this.retryMs * 12)
      this.stopTried.set(attempt.id, { at: this.nowMs(), delay, fails: fails + 1 })
      this.wakeAfter(delay)
      return false
    }
    try {
      const outcome = await this.port.engines
        .engineOfRun(attempt.run_id, attempt.agent_id)
        .stopRun({
          agentId: attempt.agent_id,
          runId: attempt.run_id!,
        })
      // A coding Stop is acknowledged only by `stopped` or `not_running`; Hermes keeps `void` = acknowledged.
      const acknowledged = isHermesRuntime(attempt.runtime)
        ? outcome !== 'unconfirmed'
        : outcome === 'stopped' || outcome === 'not_running'
      if (!acknowledged) return retry()
    } catch (error) {
      if (!(frozen && error instanceof HttpError && error.code === 'execution_frozen'))
        this.err(error)
      return retry()
    }
    // After the shutdown window the Stop stays durably owed; a late answer is not recorded into a closing database.
    if (this.abandonStops) return false
    this.stopTried.delete(attempt.id)
    await this.mutate((ctx) => {
      ctx.sqlite
        .prepare('UPDATE orc_attempts SET stop_acknowledged_at = ?, updated_at = ? WHERE id = ?')
        .run(ctx.now, ctx.now, attempt.id)
      touch(ctx, attempt.orchestration_id)
    })
    return true
  },
}

export type StopMethods = typeof stopMethods
