import type { DatabaseSync, SQLInputValue } from 'node:sqlite'
import { noteProgramHeard } from '../../domain/message-runs.ts'
import type { Observation } from '../../hub/ingest.ts'
import { guardedUpsert } from '../../hub/projections.ts'
import { readRun, runDraft, runLifecycle } from '../../domain/engine/run-records.ts'
import type { RunTranslation } from './translate-types.ts'

export function setRun(
  sqlite: DatabaseSync,
  runId: string,
  now: string,
  values: Record<string, SQLInputValue>,
): boolean {
  const row = readRun(sqlite, runId)
  return (
    guardedUpsert(sqlite, {
      table: 'runs',
      key: { id: runId },
      stateColumn: 'status',
      lifecycle: runLifecycle,
      versionColumn: 'version',
      values: {
        profile: row.profile,
        origin: row.origin,
        started_at: row.started_at,
        status: row.status,
        version: row.version + 1,
        updated_at: now,
        ...values,
      },
    }) === 'applied'
  )
}

/** The run left the queue: its process started. */
export function runningObservation(translation: RunTranslation): Observation {
  const { runId, agentId } = translation
  return {
    source: `coding:${agentId}`,
    identity: `coding:${runId}:running`,
    apply({ sqlite, now }) {
      return setRun(sqlite, runId, now, { status: 'running' })
        ? [runDraft(sqlite, runId), ...noteProgramHeard(sqlite, runId, now, false)]
        : []
    },
  }
}

/** The program sent a record the chat shows nothing of: it is not silent (RT.CC-10). */
export function heardObservation(translation: RunTranslation, index: number): Observation {
  const { runId, agentId, calls } = translation
  return {
    source: `coding:${agentId}`,
    identity: `coding:${runId}:heard:${index}`,
    apply: ({ sqlite, now }) => noteProgramHeard(sqlite, runId, now, calls.size > 0),
  }
}
