import type { TaskDetail, TaskSummary } from '@score/contract'
import { useEffect, useId, useRef, useState } from 'react'
import { Link } from 'react-router'
import { useApprovalDecision, approvalOutcome } from '../routes/chat/ApprovalCard.tsx'
import { ScoreApprovalCard } from '../routes/chat/ApprovalPlace.tsx'
import { useStreamQuery } from '../data/query-client.ts'
import { agentsQuery } from '../routes/chat/queries.ts'
import { agentDisplayName } from './bold-agents.ts'
import { isFinished, moveTo, taskMoves } from './bold-tasks-model.ts'
import { blockedTask, taskBlockedReason } from './room/task-queries.ts'
import { lateWords } from './task-start/start-words.ts'
import { useMinute } from './task-start/use-minute.ts'
import type { TaskMover } from './use-task-mover.ts'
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

/** The agent says it is finished: the person looks at it and either ends it or says what should change. */
function TaskFinished({
  task,
  mover,
  words,
}: {
  task: TaskSummary
  mover: TaskMover
  words: boolean
}) {
  const field = useRef<HTMLTextAreaElement>(null)
  // The person dropped its card on Doing: after the sheet, which takes the focus as it opens.
  useEffect(() => {
    if (!words) return
    const timer = setTimeout(() => field.current?.focus())
    return () => clearTimeout(timer)
  }, [words])
  const id = useId()
  const [text, setText] = useState('')
  const changes = useTaskPost(task.id, 'request_changes')
  const done = mover.stateOf(task)
  const still = done.busy !== null || done.sent !== null || changes.busy || changes.sent
  const error = done.error ?? changes.error
  return (
    <>
      <p>{task.note?.trim() || 'Its agent says it is finished.'}</p>
      <label htmlFor={id} className="bold-tb-kicker">
        What should change, if anything
      </label>
      <textarea
        ref={field}
        id={id}
        className="bold-tb-field bold-tb-changes"
        rows={2}
        maxLength={2000}
        value={text}
        disabled={still}
        onChange={(event) => setText(event.target.value)}
      />
      <span className="bold-tb-actions">
        <button
          type="button"
          className="btn sm"
          disabled={still}
          onClick={() => mover.choose(task, moveTo(task, 'done')!)}
        >
          {done.busy ? 'Sending…' : 'Done'}
        </button>
        <button
          type="button"
          className="btn sm ghost"
          disabled={still || !text.trim()}
          onClick={() => void changes.run(text)}
        >
          {changes.busy ? 'Sending…' : 'Ask for changes'}
        </button>
      </span>
      {changes.sent && <span role="status">Sent. Its agent goes on with it when it is free.</span>}
      {error && (
        <span className="bold-request-error" role="alert">
          {error}
        </span>
      )}
    </>
  )
}

export function NeedsBlock({
  task,
  detail,
  chat,
  mover,
  words = false,
  onWhen,
}: {
  task: TaskSummary
  detail: TaskDetail | undefined
  /** The task's own chat (`taskChat`); none for a task of nobody in no room. */
  chat: string | null
  mover: TaskMover
  /** The person is to say what should change. */
  words?: boolean
  /** Another time for a task that is blocked; none while that is being chosen. */
  onWhen?: (() => void) | undefined
}) {
  const now = useMinute()
  const unblock = useTaskPost(task.id, 'unblock')
  const approval = detail?.pendingApproval ?? null
  const blocked = blockedTask(task)
  const finished = isFinished(task)
  const late = task.start?.late != null
  if (!blocked && !approval && !finished) return null
  return (
    <div className="bold-tb-needs-block" data-protected="flex" aria-label="Needs you">
      <span className="bold-tb-kicker">Needs you</span>
      {approval ? (
        <TaskApproval detail={detail!} />
      ) : finished ? (
        <TaskFinished task={task} mover={mover} words={words} />
      ) : (
        <>
          <p>{lateWords(task, now) ?? taskBlockedReason(task)}</p>
          {/* Not while its question is still being read: that is answered, not unblocked. */}
          {taskMoves(task).some((move) => move.action === 'unblock') && (
            <span className="bold-tb-actions">
              <button
                type="button"
                className="btn sm"
                disabled={unblock.busy || unblock.sent}
                onClick={() => void unblock.run()}
              >
                {unblock.sent ? 'Sent' : unblock.busy ? 'Sending…' : late ? 'Start now' : 'Unblock'}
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
