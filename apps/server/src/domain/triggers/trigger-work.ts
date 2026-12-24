import { TRIGGER_LIMITS } from '@score/contract'
import type { WorkKind } from '../work/kinds.ts'
import { endWait } from './waits.ts'

/**
 * A trigger call as work (RT.R5-2): the lead's, or in a Direct chat that chat's agent's, under the triggers' own spend cap,
 * remembered in `trigger_calls`. It stays with the chat it was taken for, also when its trigger goes to someone else now.
 */
export const triggerWork: WorkKind = {
  wanted(sqlite, { startedBy, roomId }) {
    const live = sqlite
      .prepare('SELECT 1 FROM triggers WHERE id = ? AND deleted_at IS NULL')
      .get(startedBy)
    if (!live) return { dropped: 'This trigger was deleted.' }
    // An agent's own chat loses its agent only when that one leaves the team; a team without a lead still takes calls.
    const left = sqlite
      .prepare("SELECT 1 FROM rooms WHERE id = ? AND role = 'direct' AND lead_agent_id IS NULL")
      .get(roomId)
    if (left) return { dropped: 'The agent of this trigger is gone.' }
    return { agentId: null, spendCapUsd: TRIGGER_LIMITS.jobSpendCapUsd }
  },
  started(sqlite, { startedBy, callId }, { jobId }, now) {
    sqlite
      .prepare(
        'INSERT OR REPLACE INTO trigger_calls (trigger_id, webhook_id, received_at, job_id) VALUES (?, ?, ?, ?)',
      )
      .run(startedBy, callId, now, jobId)
    endWait(sqlite, { triggerId: startedBy, webhookId: callId }, jobId)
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
    endWait(sqlite, { triggerId: startedBy, webhookId: callId }, null)
    return []
  },
}
