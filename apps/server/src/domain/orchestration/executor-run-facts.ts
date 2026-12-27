import { isCodingRuntime, runsInProcess } from '../../engines/engine-of.ts'
import type { DatabaseSync } from 'node:sqlite'
import type { AttemptRow } from './store.ts'

export interface RunFacts {
  status: string
  output: string | null
  error: string | null
  ended_at: string | null
  terminal_source: string | null
  runtime: string | null
  /** A command of it isn't known to have ended. */
  stopping: 0 | 1
}

export const readRunFacts = (sqlite: DatabaseSync, runId: string): RunFacts | undefined =>
  sqlite
    .prepare(
      `SELECT status, output, error, ended_at, terminal_source, runtime,
              EXISTS (SELECT 1 FROM score_sandboxes WHERE run_id = runs.id AND gone_at IS NULL) AS stopping
       FROM runs WHERE id = ?`,
    )
    .get(runId) as RunFacts | undefined

/**
 * Stopped, or cut by a restart, in this process: its loop is over, and so is every command it began. Hermes and the coding
 * programs may still be working after the same word.
 */
const isCut = (run: RunFacts): boolean =>
  (run.status === 'cancelled' || run.status === 'interrupted') &&
  runsInProcess(run.runtime) &&
  run.stopping === 0

/** It says that it ended, in whatever way. */
export const isOver = (run: RunFacts): boolean =>
  ['completed', 'failed', 'cancelled', 'interrupted'].includes(run.status)

/** Only a runtime's own, confirmed terminal word is evidence; text rebuilt from history, or a run whose process group was never proven gone, is not (fix-h item 1, fix-w). */
export const isEvidence = (run: RunFacts): boolean =>
  (run.status === 'completed' || run.status === 'failed' || isCut(run)) &&
  run.terminal_source !== 'recovered' &&
  run.terminal_source !== 'unconfirmed'

/** How a run with evidence counts: one that was cut has failed. */
export const endingOf = (run: Pick<RunFacts, 'status'>): 'completed' | 'failed' =>
  run.status === 'completed' ? 'completed' : 'failed'

/** The error the lead reads. After a cut it has to know that the work may be half done, or done. */
export const errorOf = (run: RunFacts): string | null =>
  isCut(run)
    ? `${run.error ?? 'This run was stopped.'} Whether it finished what it was doing is unknown: look before you repeat it.`
    : run.error

/** A step attempt given to a coding worker (its launches are supervised units, its result is the eligible reply). */
export const isCodingStep = (attempt: Pick<AttemptRow, 'kind' | 'runtime'>): boolean =>
  attempt.kind === 'step' && isCodingRuntime(attempt.runtime)

/** The launch of the attempt's current generation has end proof in the database projection (a cheap read). */
export function codingProofIn(
  sqlite: DatabaseSync,
  attempt: Pick<AttemptRow, 'id' | 'dispatch_generation'>,
): boolean {
  const row = sqlite
    .prepare(
      `SELECT 1 FROM coding_launches l JOIN orc_generations g ON g.launch_id = l.launch_id
       WHERE g.attempt_id = ? AND g.generation = ? AND l.phase IN ('ended', 'settled') AND l.proof IS NOT NULL AND l.waiver = 0`,
    )
    .get(attempt.id, attempt.dispatch_generation)
  return row !== undefined
}
