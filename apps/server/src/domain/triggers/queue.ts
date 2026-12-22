import type { DatabaseSync } from 'node:sqlite'
import { TRIGGER_LIMITS, type JobSource } from '@score/contract'
import { takeCall as takeWork, type TakenCall } from '../work/queue.ts'

// The queue itself serves every kind of work (RT.R5-2, `domain/work/`); a trigger call enters it here.
export { hasQueued, listQueue, skipQueued, startQueued } from '../work/queue.ts'

/** What a trigger call starts: its job's room, title, source and the lead's (already redacted) opening message. */
export interface TriggerCall {
  team: string
  triggerId: string
  webhookId: string
  title: string
  source: JobSource
  opening: string
}

/** A verified call: it starts now, or waits in its team room's queue (Next up). */
export function takeCall(sqlite: DatabaseSync, call: TriggerCall, now: string): TakenCall {
  return takeWork(
    sqlite,
    {
      kind: 'trigger',
      startedBy: call.triggerId,
      callId: call.webhookId,
      roomId: call.team,
      agentId: null,
      title: call.title,
      opening: call.opening,
      source: call.source,
      spendCapUsd: TRIGGER_LIMITS.jobSpendCapUsd,
    },
    now,
  )
}
