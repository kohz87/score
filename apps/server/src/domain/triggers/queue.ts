import type { DatabaseSync } from 'node:sqlite'
import { TRIGGER_LIMITS, type JobSource } from '@score/contract'
import { takeCall as takeWork, type TakenCall } from '../work/queue.ts'
import { noteWait } from './waits.ts'

// The queue itself serves every kind of work (RT.R5-2, `domain/work/`); a trigger call enters it here.

/** What a trigger call starts: its job's room (a team's, or an agent's own), title, source and (redacted) opening message. */
export interface TriggerCall {
  roomId: string
  triggerId: string
  webhookId: string
  title: string
  source: JobSource
  opening: string
}

/** A verified call: it starts now, or waits in its room's queue (Next up). */
export function takeCall(sqlite: DatabaseSync, call: TriggerCall, now: string): TakenCall {
  const taken = takeWork(
    sqlite,
    {
      kind: 'trigger',
      startedBy: call.triggerId,
      callId: call.webhookId,
      roomId: call.roomId,
      agentId: null,
      title: call.title,
      opening: call.opening,
      source: call.source,
      spendCapUsd: TRIGGER_LIMITS.jobSpendCapUsd,
    },
    now,
  )
  if (!taken.started) noteWait(sqlite, taken.queueId, call)
  return taken
}
