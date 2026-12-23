import type { AgentSummary, Message } from '@score/contract'
import { useMemo, type ReactNode } from 'react'
import { useRequests } from '../../routes/chat/approval-by-id.ts'
import { requestRuns } from './approval-lines.ts'
import { requestState } from './approval-queue.ts'
import { RequestLines } from './RequestLines.tsx'
import { approvalInRoom } from './room-model.ts'

/** The lines the requests of a conversation leave, and the requests no message draws itself (`pointers`). */
export function useRequestLines(
  items: readonly Message[],
  roomId: string,
  agents: AgentSummary[],
): { pointers: ReadonlySet<string>; linesAt: (messageId: string) => ReactNode } {
  const runs = useMemo(() => requestRuns(items), [items])
  const known = useRequests([...runs.values()].flat())
  const pointers = new Set(
    [...known].flatMap(([id, request]) =>
      // One that waits for an answer in another room has no card in this one's queue: its message draws it.
      typeof request !== 'string' &&
      requestState(request) === 'waiting' &&
      !approvalInRoom(request, roomId)
        ? []
        : [id],
    ),
  )
  return {
    pointers,
    linesAt: (messageId) => {
      const ids = runs.get(messageId)
      if (!ids) return null
      return <RequestLines requests={ids.map((id) => known.get(id)!)} agents={agents} />
    },
  }
}
