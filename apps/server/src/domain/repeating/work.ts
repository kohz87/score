import type { DatabaseSync } from 'node:sqlite'
import { lifecycleOf } from '../agent-lifecycle.ts'
import { workPaused } from '../work/paused.ts'
import { CHAT_DELETED, type WorkKind, type WorkRef, type WorkTerms } from '../work/kinds.ts'
import { noteFailure, noteFire, noteStart, ONE_TIME, readFire, readRow } from './rows.ts'

/**
 * Why the agent takes no work just now, though it will again without anybody changing the job. Asked when a time is due, and
 * again when a run that waited gets its turn: a pause may have come between.
 */
export function whyNotNow(sqlite: DatabaseSync, agentId: string): string | null {
  if (workPaused(sqlite, agentId)) return 'Paused from Score.'
  const state = lifecycleOf(sqlite, agentId)?.state
  return state === 'setting_up' || state === 'deleting' ? 'This agent isn’t ready yet.' : null
}

/** Whether a run that waits is still one of the job as it is. A job for one time is off as soon as its time was taken. */
export const isOn = (row: { enabled: boolean; paused_reason: string | null }): boolean =>
  row.enabled || row.paused_reason === ONE_TIME

function wanted(
  sqlite: DatabaseSync,
  { startedBy, callId, roomId }: WorkRef,
): WorkTerms | { dropped: string } {
  const row = readRow(sqlite, startedBy)
  if (!row || row.removed_at !== null) return { dropped: 'This job was removed.' }
  if (!isOn(row) && !readFire(sqlite, startedBy, callId)?.by_hand) return { dropped: TURNED_OFF }
  if (row.room_id !== null ? row.room_id !== roomId : !isDirect(sqlite, roomId))
    return { dropped: 'This job works in another chat now.' }
  const notNow = whyNotNow(sqlite, row.agent_id)
  if (notNow !== null) return { dropped: notNow }
  return {
    agentId: row.agent_id,
    spendCapUsd: row.spend_cap_usd,
    ...(row.model ? { model: row.model } : {}),
  }
}

const isDirect = (sqlite: DatabaseSync, roomId: string): boolean =>
  sqlite.prepare("SELECT 1 FROM rooms WHERE id = ? AND role = 'direct'").get(roomId) !== undefined

export const TURNED_OFF = 'This job was turned off.'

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
