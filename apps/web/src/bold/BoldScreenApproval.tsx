import type { AgentSummary, Approval, ApprovalChoice, Job, Message } from '@score/contract'
import { useEffect, useRef } from 'react'
import { Link } from 'react-router'
import { useAnswers, withAnswer } from '../routes/chat/approval-answers.ts'
import type { ListPress } from '../routes/chat/approval-list-model.ts'
import { ScoreApprovalParts } from '../routes/chat/ApprovalPlace.tsx'
import { isScoreApproval } from '../routes/chat/score-approval-model.ts'
import { clock } from '../routes/watch/watch-model.ts'
import { agentDisplayName } from './bold-agents.ts'
import { boldJobLink } from './bold-links.ts'
import { AllowAll } from './room/AllowAll.tsx'
import { byAge } from './room/approval-queue.ts'
import { QueueFoot } from './room/QueueFoot.tsx'
import { approvalNeedsYou } from './room/room-model.ts'
import { useRequestQueue } from './room/use-request-queue.ts'

/** One waiting request, as the screen's card says it, with the same answers as the chat's. */
function ApprovalBar({
  approval,
  agent,
  jobs,
  messages,
  error,
  onAnswer,
}: {
  approval: Approval
  agent: AgentSummary
  jobs: Job[]
  messages: Message[]
  error: string | null
  onAnswer: (choice: ApprovalChoice, event?: { detail: number }, list?: ListPress) => void
}) {
  const name = agentDisplayName(agent)
  const retrying = approval.actionable && approval.delivery === 'failed'
  const jobId = approvalJobId(approval, jobs, messages)
  if (isScoreApproval(approval))
    return (
      <div className="bold-approval-body bold-approval-body--score">
        <ScoreApprovalParts
          approval={approval}
          agentName={name}
          busy={false}
          error={error}
          decide={(choice, list) => onAnswer(choice, undefined, list)}
        />
      </div>
    )
  return (
    <div className="bold-approval-body">
      <span className="bold-screen-asked">
        <b>
          {name} needs you · {approval.command ? 'Command' : 'Question'}
        </b>
        <span>Asked you at {clock(approval.createdAt)}</span>
      </span>
      <span className="watch-approval__text">
        {approval.subagentId
          ? `A subagent of ${name} wants to run this`
          : `${name} stopped and is waiting for you`}
        {': '}
        {approval.command ? <code>{approval.command}</code> : approval.title}
        {retrying && (
          <span className="bold-screen-answer"> Couldn’t deliver your answer. Try again.</span>
        )}
        {error && (
          <span className="watch-approval__error" role="alert">
            {' '}
            {error}
          </span>
        )}
      </span>
      <span className="bold-screen-approval-actions">
        {approval.actionable && approval.choices.includes('once') && (
          <button
            type="button"
            className="watch-approval__go"
            onClick={(event) => onAnswer('once', event)}
          >
            {retrying ? 'Retry' : 'Approve'}
          </button>
        )}
        {approval.actionable && approval.choices.includes('deny') && (
          <button
            type="button"
            className="watch-approval__no"
            onClick={(event) => onAnswer('deny', event)}
          >
            Deny
          </button>
        )}
        {!approval.actionable && (
          <Link className="watch-approval__link" to={jobId ? boldJobLink(jobId) : '/b'}>
            {jobId ? 'Answer in the job' : 'Answer in the team room'}
          </Link>
        )}
      </span>
    </div>
  )
}

/** The job that holds the approval's card message; the contract's Approval itself has no job id. */
function approvalJobId(approval: Approval, jobs: Job[], messages: Message[]): string | null {
  const message = messages.find((item) =>
    item.parts.some((part) => part.kind === 'approval' && part.approvalId === approval.id),
  )
  return message?.jobId && jobs.some((job) => job.id === message.jobId) ? message.jobId : null
}

export function BoldScreenAsk({
  live,
  approvals,
  agent,
  jobs,
  messages,
  onGoLive,
}: {
  live: boolean
  approvals: Approval[]
  agent: AgentSummary
  jobs: Job[]
  messages: Message[]
  onGoLive: () => void
}) {
  const answers = useAnswers()
  const waiting = approvals
    .map((approval) => withAnswer(approval, answers))
    .filter((approval) => approval.agentId === agent.id && approvalNeedsYou(approval))
    .toSorted(byAge)
  const requests = useRequestQueue(waiting)
  const { queue } = requests
  // An answered card takes the focus with it: the next one gets it, else the place it stood in.
  const place = useRef<HTMLDivElement>(null)
  const inside = useRef(false)
  const current = queue?.current.id
  useEffect(() => {
    if (!inside.current || document.activeElement !== document.body) return
    const card = place.current?.querySelector<HTMLElement>('.bold-approval')
    ;(card ?? place.current)?.focus({ preventScroll: true })
  }, [current])
  return (
    <div
      className="bold-screen-ask"
      ref={place}
      tabIndex={-1}
      onFocus={() => {
        inside.current = true
      }}
      onBlur={({ relatedTarget }) => {
        // A card that goes has nowhere to send the focus; anything else that takes it is outside.
        inside.current = relatedTarget === null || !!place.current?.contains(relatedTarget)
      }}
    >
      <span className="bold-sr-only" role="status">
        {requests.spoken}
      </span>
      {live && queue && (
        <div
          className={`watch-approval bold-screen-approval bold-request bold-approval${isScoreApproval(queue.current) ? ' score-approval' : ''}`}
          role="group"
          tabIndex={-1}
          aria-label="Approval needed"
          data-protected="flex"
          data-settling={requests.settling ? '' : undefined}
        >
          {requests.confirming ? (
            <AllowAll
              requests={requests.batch}
              agents={[agent]}
              onBack={requests.back}
              onAllow={requests.allowBatch}
            />
          ) : (
            <ApprovalBar
              key={queue.current.id}
              approval={queue.current}
              agent={agent}
              jobs={jobs}
              messages={messages}
              error={requests.errorOf(queue.current.id)}
              onAnswer={(choice, event, list) =>
                requests.answer(queue.current, choice, event, list)
              }
            />
          )}
          <QueueFoot queue={queue} requests={requests} agents={[agent]} />
        </div>
      )}
      {!live && queue && (
        <button
          type="button"
          className="bold-screen-needs-live"
          data-protected="inline-flex"
          onClick={onGoLive}
        >
          Needs you — go live
        </button>
      )}
    </div>
  )
}
