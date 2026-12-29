import type { AgentSummary, Approval, Job, Message } from '@score/contract'
import { useMemo, useState, type ReactNode } from 'react'
import { approvalKind, isScoreApproval } from '../../routes/chat/score-approval-model.ts'
import { agentDisplayName } from '../bold-agents.ts'
import { AllowAll } from './AllowAll.tsx'
import { byAge } from './approval-queue.ts'
import { approvalIdsOf, placeOf, requestRuns } from './approval-lines.ts'
import { ApprovalRequest } from './ApprovalRequest.tsx'
import type { PinAnchor } from './needs-slots.tsx'
import { PinCard } from './PinCards.tsx'
import { QueueFoot } from './QueueFoot.tsx'
import { approvalInRoom } from './room-model.ts'
import { ScrollHold } from './ScrollHold.tsx'
import { useRequestQueue } from './use-request-queue.ts'

/**
 * RT.U1-20: the permission requests of one chat. The oldest is a whole card; the others wait behind it, as a number and a
 * list. An answered one leaves at once and the next takes its place, so the answers stay where they were.
 */
export function RoomApprovals({
  roomId,
  approvals,
  messages,
  jobs,
  selectedJob,
  agents,
  foot,
}: {
  roomId: string
  /** The requests that wait on the person, from any chat. */
  approvals: Approval[]
  messages: Message[]
  jobs: Job[]
  selectedJob: string
  agents: AgentSummary[]
  /** What stands under the card that is shown. */
  foot?: (approvalId: string) => ReactNode
}) {
  const runs = useMemo(
    () => requestRuns(messages.toSorted((a, b) => a.createdAt.localeCompare(b.createdAt))),
    [messages],
  )
  const jobOf = (approval: Approval) => {
    const message = messages.find((item) => approvalIdsOf(item).includes(approval.id))
    return jobs.find((item) => item.id === message?.jobId)
  }
  // A request that names no chat shows in every chat, so it stands behind the chat's own and never hides one.
  const elsewhere = (approval: Approval) =>
    Number(
      !approval.refs.some((ref) => ref.kind === 'room') &&
        !messages.some((message) => approvalIdsOf(message).includes(approval.id)),
    )
  const waiting = approvals
    // The read is of every chat: a request that names only other rooms belongs to theirs.
    .filter((approval) => {
      if (!approvalInRoom(approval, roomId)) return false
      // The approvals read is complete; the message window is not. A request whose message is older than the loaded page
      // still shows, with no job: the selected one is not its job.
      const known = jobOf(approval)
      return !known || selectedJob === 'all' || known.id === selectedJob
    })
    .toSorted((a, b) => elsewhere(a) - elsewhere(b) || byAge(a, b))
  const requests = useRequestQueue(waiting)
  const { queue, confirming, listed } = requests

  // The card stays where the first of them asked for as long as any waits: the next one comes to the pointer.
  const [held, setHeld] = useState<string | null>(null)
  const own = queue ? (placeOf(runs, queue.current.id) ?? null) : null
  const place = queue ? (held ?? own) : null
  if (place !== held) setHeld(place)

  return (
    <>
      <span className="bold-sr-only" role="status">
        {requests.spoken}
      </span>
      {queue && (
        <Card
          approval={queue.current}
          count={queue.total}
          settling={requests.settling}
          agents={agents}
          anchor={{ message: place, job: jobOf(queue.current)?.id }}
        >
          {confirming ? (
            <AllowAll
              requests={requests.batch}
              agents={agents}
              onBack={requests.back}
              onAllow={requests.allowBatch}
            />
          ) : (
            <ApprovalRequest
              key={queue.current.id}
              approval={queue.current}
              job={jobOf(queue.current)}
              agents={agents}
              error={requests.errorOf(queue.current.id)}
              onAnswer={(choice, event, list) =>
                requests.answer(queue.current, choice, event, list)
              }
            />
          )}
          {foot?.(queue.current.id)}
          <QueueFoot queue={queue} requests={requests} agents={agents} />
        </Card>
      )}
      <ScrollHold of={[queue?.current.id, queue?.total, listed, confirming].join()} />
    </>
  )
}

/** The one frame all of a chat's requests take turns in: it stays, so nothing around it moves. */
function Card({
  approval,
  count,
  settling,
  agents,
  anchor,
  children,
}: {
  approval: Approval
  count: number
  settling: boolean
  agents: AgentSummary[]
  anchor: PinAnchor
  children: ReactNode
}) {
  const agent = agents.find((item) => item.id === approval.agentId)
  const name = agent ? agentDisplayName(agent) : approval.agentId
  return (
    <PinCard
      pinKey={`approval:${approval.id}`}
      since={approval.createdAt}
      label={isScoreApproval(approval) ? `${name}, ${approvalKind(approval)}` : approval.title}
      variant="approval"
      anchor={anchor}
      count={count}
      settling={settling}
    >
      {children}
    </PinCard>
  )
}
