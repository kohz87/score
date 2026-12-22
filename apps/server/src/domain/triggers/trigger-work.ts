import { TRIGGER_LIMITS } from '@score/contract'
import type { WorkKind } from '../work/kinds.ts'

/** A trigger call as work (RT.R5-2): the lead's, under the triggers' own spend cap, remembered in `trigger_calls`. */
export const triggerWork: WorkKind = {
  wanted(sqlite, { startedBy }) {
    const live = sqlite
      .prepare('SELECT 1 FROM triggers WHERE id = ? AND deleted_at IS NULL')
      .get(startedBy)
    return live
      ? { agentId: null, spendCapUsd: TRIGGER_LIMITS.jobSpendCapUsd }
      : { dropped: 'This trigger was deleted.' }
  },
  started(sqlite, { startedBy, callId }, { jobId }, now) {
    sqlite
      .prepare(
        'INSERT OR REPLACE INTO trigger_calls (trigger_id, webhook_id, received_at, job_id) VALUES (?, ?, ?, ?)',
      )
      .run(startedBy, callId, now, jobId)
    return []
  },
  /** Skipped by the person: its webhook id stays answered, so a retry doesn't queue it again. */
  dropped(sqlite, { startedBy, callId }, why, now) {
    if (why.by === 'person')
      sqlite
        .prepare(
          'INSERT OR REPLACE INTO trigger_calls (trigger_id, webhook_id, received_at, job_id) VALUES (?, ?, ?, NULL)',
        )
        .run(startedBy, callId, now)
    return []
  },
}
