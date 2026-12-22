import type { DatabaseSync } from 'node:sqlite'
import { CHAT_DELETED, type WorkKind, type WorkRef, type WorkTerms } from '../work/kinds.ts'
import { noteFailure, noteFire, noteStart, ONE_TIME, readFire, readRow } from './rows.ts'

function wanted(
  sqlite: DatabaseSync,
  { startedBy, callId, roomId }: WorkRef,
): WorkTerms | { dropped: string } {
  const row = readRow(sqlite, startedBy)
  if (!row || row.removed_at !== null) return { dropped: 'This job was removed.' }
  // A job for one time is off as soon as its time was taken; the run that waits is still wanted.
  const on = row.enabled || row.paused_reason === ONE_TIME
  if (!on && !readFire(sqlite, startedBy, callId)?.by_hand)
    return { dropped: 'This job was turned off.' }
  if (row.room_id !== null ? row.room_id !== roomId : !isDirect(sqlite, roomId))
    return { dropped: 'This job works in another chat now.' }
  return {
    agentId: row.agent_id,
    spendCapUsd: row.spend_cap_usd,
    ...(row.model ? { model: row.model } : {}),
  }
}

const isDirect = (sqlite: DatabaseSync, roomId: string): boolean =>
  sqlite.prepare("SELECT 1 FROM rooms WHERE id = ? AND role = 'direct'").get(roomId) !== undefined

/** One time of a repeating job as work (RT.R5-3): its agent's, remembered in `score_fires`. */
export const scheduleWork: WorkKind = {
  wanted,
  started(sqlite, { startedBy: id, callId: dueAt }, made, now) {
    noteStart(sqlite, { id, dueAt }, made, now)
    return []
  },
  dropped(sqlite, call, why, now) {
    const fire = { id: call.startedBy, dueAt: call.callId }
    if (why.by === 'person')
      noteFire(sqlite, fire, { outcome: 'skipped', reason: 'You skipped this.' }, now)
    else if (why.reason === CHAT_DELETED || 'dropped' in wanted(sqlite, call))
      noteFire(sqlite, fire, { outcome: 'skipped', reason: why.reason }, now)
    else noteFailure(sqlite, fire, why.reason, now)
    return []
  },
}
