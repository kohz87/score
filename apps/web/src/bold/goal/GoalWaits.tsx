import type { Approval, GoalWork } from '@score/contract'
import type { ReactNode } from 'react'
import { Link } from 'react-router'
import { useApprovals } from '../../routes/chat/approval-answers.ts'
import { boldRoomLink } from '../bold-links.ts'
import { approvalNeedsYou } from '../room/room-model.ts'

/** The request for which the agent at work stands still, or null. */
export function useAsk(work: GoalWork | null): Approval | null {
  const { data } = useApprovals()
  const now = work?.now?.kind === 'agent' && work.now.waits ? work.now : null
  const asks = data?.find(
    (one) =>
      approvalNeedsYou(one) &&
      one.refs.some((ref) => ref.kind === 'run' && ref.runId === now?.runId),
  )
  return (now && asks) ?? null
}

/**
 * Instead of what happens now: the agent at work asked for a yes and stands still. In long work it can go on while the card stays;
 * then it works. The card is in the room it works in.
 */
export function GoalWaits({
  work,
  roomId,
  children,
}: {
  work: GoalWork | null
  /** Where this is shown: a way to the same room would lead nowhere. */
  roomId: string
  children: ReactNode
}) {
  const asks = useAsk(work)
  if (!asks || work?.now?.kind !== 'agent') return children
  const words = `${work.now.name} waits for your yes`
  const rooms = asks.refs.flatMap((ref) => (ref.kind === 'room' ? [ref.roomId] : []))
  const room = rooms[0] ?? work.chat?.roomId ?? roomId
  if (rooms.includes(roomId) || room === roomId) return words
  return (
    <Link className="link" to={boldRoomLink(room)}>
      {words}
    </Link>
  )
}
