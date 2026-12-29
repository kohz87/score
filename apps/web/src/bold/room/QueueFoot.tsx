import type { AgentSummary, Approval } from '@score/contract'
import { useId } from 'react'
import { allowAll, type Queue } from './approval-queue.ts'
import { ApprovalRows } from './ApprovalRows.tsx'
import { requestPlace } from './press-guard.ts'
import { StepRow } from './StepRow.tsx'
import type { RequestQueue } from './use-request-queue.ts'

/** Under the card while others wait: "1 of 7", the list behind "6 more", and "Allow all 7" where the server's words allow it. */
export function QueueFoot({
  queue: { current, others, place, total },
  requests,
  agents,
}: {
  queue: Queue<Approval>
  requests: RequestQueue
  agents: AgentSummary[]
}) {
  const id = useId()
  const waiting = others.toSpliced(place - 1, 0, current)
  if (!requests.many || requests.confirming) return null
  if (total === 1)
    return (
      <div className="bold-queue-row" data-protected="flex">
        <span className="bold-queue-place">The last one</span>
      </div>
    )
  return (
    <>
      <StepRow
        place={place}
        total={total}
        what="request"
        onStep={(to) => requests.step(waiting[to - 1]!.id)}
      >
        <button
          type="button"
          className="btn sm ghost"
          aria-expanded={requests.listed}
          onClick={() => requests.setListed(!requests.listed)}
        >
          {total - 1} more
        </button>
        {allowAll(waiting) && (
          <button
            ref={requestPlace(`ask-all:${id}`)}
            type="button"
            className="btn sm ghost bold-queue-ask"
            data-protected="any"
            onClick={requests.ask}
          >
            Allow all {total}…
          </button>
        )}
      </StepRow>
      {requests.listed && (
        <ApprovalRows
          requests={others}
          agents={agents}
          errorOf={requests.errorOf}
          onOpen={requests.step}
          onAnswer={requests.answer}
        />
      )}
    </>
  )
}
