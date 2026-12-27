import { randomUUID } from 'node:crypto'
import type { ScoreDb } from '../../db/index.ts'
import { runDraft } from '../../domain/engine/run-records.ts'
import { TOOL_CUT } from '../../domain/open-tools.ts'
import type { Ingest } from '../../hub/ingest.ts'
import type { ModelFacts } from './admission.ts'
import { finishRun } from './finish.ts'
import { totalsOf } from './run-row.ts'
import { endUnknown } from './tool-views.ts'

/**
 * After a restart no turn goes on (RT-runtime.md 3.5): it could pay twice, or do a thing twice. Open runs of this engine end;
 * a call without a result becomes one of unknown cost, and a tool that never said how it ended one that nobody knows about,
 * also of a run that something else ended (`reset-history`). A second time finds nothing. The sandboxes come before this.
 */
export async function recoverRuns(
  db: ScoreDb,
  ingest: Pick<Ingest, 'submit'>,
  models: Partial<ModelFacts> = {},
): Promise<void> {
  const open = db.read((sqlite) =>
    sqlite
      .prepare(
        `SELECT id FROM runs WHERE runtime = 'score' AND status IN ('queued', 'running', 'waiting_for_approval')
         ORDER BY started_at, id`,
      )
      .all(),
  ) as { id: string }[]
  for (const { id } of open)
    await finishRun(
      ingest,
      id,
      { status: 'interrupted', code: 'interrupted', leftOutTurns: 0 },
      models,
    )
  const cutTools = db.read((sqlite) =>
    sqlite
      .prepare(
        `SELECT run_id FROM score_tool_runs WHERE state = 'started'
         UNION SELECT t.run_id FROM tool_calls t JOIN runs r ON r.id = t.run_id
               WHERE t.status = 'running' AND r.runtime = 'score' ORDER BY 1`,
      )
      .all(),
  ) as { run_id: string }[]
  for (const { run_id } of cutTools)
    await ingest.submit({
      source: 'score:runs',
      identity: `score:${run_id}:tools:${randomUUID()}`,
      apply({ sqlite, now }) {
        endUnknown(sqlite, run_id, TOOL_CUT.interrupted, now)
        return []
      },
    })
  const unanswered = (): string[] =>
    db.sqlite
      .prepare("SELECT DISTINCT run_id FROM model_calls WHERE outcome = 'started' ORDER BY run_id")
      .all()
      .map((row) => (row as { run_id: string }).run_id)
  for (const runId of unanswered())
    await ingest.submit({
      source: 'score:runs',
      identity: `score:${runId}:calls:${randomUUID()}`,
      apply({ sqlite, now }) {
        sqlite
          .prepare(
            `UPDATE model_calls SET outcome = 'failed', error_code = 'interrupted', ended_at = ?
             WHERE run_id = ? AND outcome = 'started'`,
          )
          .run(now, runId)
        // Only what the run cost: how it ended is settled. Without a row the run was pruned and its calls stay behind.
        const totals = totalsOf(sqlite, runId)
        const { changes } = sqlite
          .prepare(
            `UPDATE runs SET cost_usd = ?, cost_kind = ?, input_tokens = ?, output_tokens = ?,
               version = version + 1, updated_at = ? WHERE id = ?`,
          )
          .run(
            totals['cost_usd']!,
            totals['cost_kind']!,
            totals['input_tokens']!,
            totals['output_tokens']!,
            now,
            runId,
          )
        return changes ? [runDraft(sqlite, runId)] : []
      },
    })
}
