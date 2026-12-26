import type { AgentSummary, TaskDetail, TaskSummary } from '@score/contract'
import { Link } from 'react-router'
import { useApprovalDecision, approvalOutcome } from '../routes/chat/ApprovalCard.tsx'
import { ScoreApprovalCard } from '../routes/chat/ApprovalPlace.tsx'
import { useStreamQuery } from '../data/query-client.ts'
import { agentsQuery } from '../routes/chat/queries.ts'
import { agentDisplayName } from './bold-agents.ts'
import { taskMoves } from './bold-tasks-model.ts'
import { blockedTask, taskBlockedReason } from './room/task-queries.ts'
import { TaskNeed } from './TaskNeed.tsx'
import { useTaskPost } from './use-task-post.ts'

function TaskApproval({ detail }: { detail: TaskDetail }) {
  const approval = detail.pendingApproval
  const agents = useStreamQuery(agentsQuery).data ?? []
  const { posted, busy, error, decide } = useApprovalDecision(
    approval?.id ?? '',
    approval ?? undefined,
  )
  if (!approval) return null
  // This card brings its own `data-protected`.
  if (approval.list)
    return (
      <ScoreApprovalCard
        approval={approval}
        answering={{ posted, busy, error, decide }}
        agentName={approval.agentId}
        className="chat-approval"
      />
    )
  const current = posted && approval.delivery === 'none' ? posted : approval
  const owner = agents.find((agent) => agent.id === current.agentId)
  const outcome = approvalOutcome(current)
  const open = current.actionable && outcome === null && !busy
  return (
    <div className="bold-tb-approval">
      {current.subagentId && (
        <span>
          A subagent of {owner ? agentDisplayName(owner) : current.agentId} wants to run this
        </span>
      )}
      <b>{current.title}</b>
      {current.command && <code className="bold-tb-command">{current.command}</code>}
      {!current.actionable && outcome === null && (
        <span>Answer this in Hermes where the task was created.</span>
      )}
      {current.actionable && outcome === null && (
        <span className="bold-tb-actions">
          {current.choices.includes('once') && (
            <button
              type="button"
              className="btn sm"
              disabled={!open}
              onClick={() => void decide('once')}
            >
              Allow
            </button>
          )}
          {current.choices.includes('deny') && (
            <button
              type="button"
              className="btn sm ghost"
              disabled={!open}
              onClick={() => void decide('deny')}
            >
              Don’t allow
            </button>
          )}
        </span>
      )}
      {(busy || outcome) && <span role="status">{busy ? 'Sending…' : outcome}</span>}
      {error && (
        <span className="bold-request-error" role="alert">
          {error}
        </span>
      )}
    </div>
  )
}

export function NeedsBlock({
  task,
  detail,
  chat,
  agents,
  words = false,
  onWhen,
}: {
  task: TaskSummary
  detail: TaskDetail | undefined
  /** The task's own chat (`taskChat`); none for a task of nobody in no room. */
  chat: string | null
  agents: AgentSummary[]
  /** The person is to write: an answer, or what should change. */
  words?: boolean
  /** Another time for a task that is blocked; none while that is being chosen. */
  onWhen?: (() => void) | undefined
}) {
  const unblock = useTaskPost(task.id, 'unblock')
  const approval = detail?.pendingApproval ?? null
  const blocked = blockedTask(task)
  if (!blocked && !approval && !task.need) return null
  return (
    <div className="bold-tb-needs-block" data-protected="flex" aria-label="Needs you">
      <span className="bold-tb-kicker">Needs you</span>
      {approval ? (
        <TaskApproval detail={detail!} />
      ) : task.need ? (
        <TaskNeed {...{ task, agents, words, onWhen }} />
      ) : (
        <>
          <p>{taskBlockedReason(task)}</p>
          {/* Not while its question is still being read: that is answered, not unblocked. */}
          {taskMoves(task).some((move) => move.action === 'unblock') && (
            <span className="bold-tb-actions">
              <button
                type="button"
                className="btn sm"
                disabled={unblock.busy || unblock.sent}
                onClick={() => void unblock.run()}
              >
                {unblock.sent ? 'Sent' : unblock.busy ? 'Sending…' : 'Unblock'}
              </button>
              {onWhen && (
                <button
                  type="button"
                  className="btn sm ghost"
                  disabled={unblock.busy || unblock.sent}
                  onClick={onWhen}
                >
                  Choose when…
                </button>
              )}
            </span>
          )}
          {unblock.sent && <span role="status">Sent. It goes on when its agent is free.</span>}
          {unblock.error && (
            <span className="bold-request-error" role="alert">
              {unblock.error}
            </span>
          )}
        </>
      )}
      {chat && (
        <Link className="bold-tb-room-link" to={chat}>
          Open its chat
        </Link>
      )}
    </div>
  )
}
