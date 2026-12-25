import type { AgentSummary, Approval } from '@score/contract'
import { useEffect, useRef } from 'react'
import { listFacts } from '../../routes/chat/approval-list-model.ts'
import { NameWords } from '../../routes/chat/ListedCall.tsx'
import { approvalReasons, placeLine, programFacts } from '../../routes/chat/score-approval-model.ts'
import { agentDisplayName } from '../bold-agents.ts'

/** The step before "Allow all": every request in full, as its own card would show it. Each is allowed once, by itself. */
export function AllowAll({
  requests,
  agents,
  onBack,
  onAllow,
}: {
  requests: readonly Approval[]
  agents: AgentSummary[]
  onBack: () => void
  onAllow: (event: { detail: number }) => void
}) {
  const title = useRef<HTMLElement>(null)
  useEffect(() => title.current?.focus({ preventScroll: true }), [])
  const agent = agents.find((item) => item.id === requests[0]?.agentId)
  const name = agent ? agentDisplayName(agent) : requests[0]?.agentId
  return (
    <div className="bold-approval-body">
      <b className="bold-request-title" ref={title} tabIndex={-1}>
        Allow these {requests.length} requests of {name}, each once?
      </b>
      <ol
        className="bold-queue-all"
        data-protected="flex"
        aria-label="What you would allow"
        tabIndex={0}
      >
        {requests.map((approval) => (
          <li key={approval.id}>
            {approval.list?.calls.map((call) => (
              <NameWords key={call.n} call={call} />
            ))}
            <code>{approval.command}</code>
            {programFacts(approval).map((fact) => (
              <span key={fact}>{fact}</span>
            ))}
            {approvalReasons(approval).map((reason, index) => (
              <span key={index}>{reason}</span>
            ))}
            <span>{approval.list ? listFacts(approval.list, null) : placeLine(approval)}</span>
          </li>
        ))}
      </ol>
      <span className="row wrap bold-approval-actions" data-request-answers>
        <button type="button" className="btn sm" onClick={onAllow}>
          Allow these {requests.length}
        </button>
        <button type="button" className="btn sm ghost" onClick={onBack}>
          Back
        </button>
      </span>
    </div>
  )
}
