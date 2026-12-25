import { completeRunMessage } from '../../src/domain/message-runs.ts'
import { runDraft } from '../../src/domain/engine/run-records.ts'
import type { Ingest } from '../../src/hub/ingest.ts'

/** A run whose record is lost, and whose text was found again: `completed`, but the text proves no end (`recovered`). */
export const recoverText = (ingest: Ingest, runId: string, output: string) =>
  ingest.submit({
    source: 'test',
    identity: `recovered:${runId}`,
    apply({ sqlite, now }) {
      sqlite
        .prepare(
          `UPDATE runs SET status = 'completed', terminal_source = 'recovered', ended_at = ?1, updated_at = ?1,
             output = ?2, error = NULL WHERE id = ?3`,
        )
        .run(now, output, runId)
      return [
        runDraft(sqlite, runId),
        ...completeRunMessage(sqlite, runId, now, { output, handoffs: true, status: 'completed' }),
      ]
    },
  })
