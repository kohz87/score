import { RoomQueueResponseSchema, type RoomQueueResponse } from '@score/contract'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect } from 'react'
import { apiFetch } from '../../data/api.ts'
import { useStream } from '../../data/query-client.ts'

export const roomQueueKey = (roomId: string) => ['bold', 'room-queue', roomId]

/**
 * What waits in a chat's Next up. Its changes are announced as the room's `room.upserted`; it is read again then. `card`: read
 * anew for each card it stands on, since a new approval or question changes nothing in the queue itself.
 */
export function useRoomQueue(roomId: string, card?: string): RoomQueueResponse | undefined {
  const queryClient = useQueryClient()
  const stream = useStream()
  useEffect(
    () =>
      stream.subscribe((event) => {
        if (event.type === 'room.upserted' && event.data.id === roomId)
          void queryClient.invalidateQueries({ queryKey: roomQueueKey(roomId) })
      }),
    [queryClient, roomId, stream],
  )
  return useQuery({
    queryKey: card === undefined ? roomQueueKey(roomId) : [...roomQueueKey(roomId), card],
    queryFn: async ({ signal }) =>
      RoomQueueResponseSchema.parse(
        await apiFetch(`rooms/${encodeURIComponent(roomId)}/queue`, { signal }),
      ),
  }).data
}
