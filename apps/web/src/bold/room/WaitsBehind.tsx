import type { RoomQueueResponse } from '@score/contract'
import { useRoomQueue } from './room-queue.ts'

/** "2 more from Portal and 1 from Mail wait behind this"; null when nothing waits for this card. */
export function waitsBehind(
  queue: Pick<RoomQueueResponse, 'items' | 'heldBy'> | undefined,
  card: string,
): string | null {
  if (!queue?.heldBy.includes(card) || queue.items.length === 0) return null
  const apps = new Map<string, number>()
  for (const { source } of queue.items) apps.set(source.app, (apps.get(source.app) ?? 0) + 1)
  const [first, ...rest] = [...apps].map(([app, count], at) =>
    at === 0 ? `${count} more from ${app}` : `${count} from ${app}`,
  )
  const who = rest.length ? `${[first, ...rest.slice(0, -1)].join(', ')} and ${rest.at(-1)}` : first
  return `${who} ${queue.items.length === 1 ? 'waits' : 'wait'} behind this`
}

/** On the bell's card of an approval or a question (RT.U3-18): the calls of apps that can't start before it is answered. */
export function WaitsBehind({ roomId, card }: { roomId: string; card: string }) {
  const words = waitsBehind(useRoomQueue(roomId, card), card)
  return (
    words && (
      <p className="bold-waits-behind" data-protected="block">
        {words}
      </p>
    )
  )
}
