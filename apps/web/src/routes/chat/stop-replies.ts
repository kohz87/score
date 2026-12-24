import { apiFetch } from '../../data/api.ts'
import { newId } from '../../data/ids.ts'

/** Stops these replies of a room that are being written. */
export const stopReplies = (roomId: string, messageIds: readonly string[]) =>
  Promise.all(
    messageIds.map((id) =>
      apiFetch(`rooms/${encodeURIComponent(roomId)}/messages/${encodeURIComponent(id)}/stop`, {
        method: 'POST',
        headers: { 'Idempotency-Key': newId() },
        body: '{}',
      }),
    ),
  )
