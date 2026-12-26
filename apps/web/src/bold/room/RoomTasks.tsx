import type { AgentSummary, TaskSummary } from '@score/contract'
import { useMemo, useRef, useState } from 'react'
import { AgentGlyph } from '../../components/AgentGlyph.tsx'
import { ApiError } from '../../data/api.ts'
import { newId } from '../../data/ids.ts'
import { useStreamQuery } from '../../data/query-client.ts'
import { useApprovals } from '../../routes/chat/approval-answers.ts'
import { agentNameColor } from '../bold-agents.ts'
import { unseen } from '../code/code-words.ts'
import { byGift, giftKey, GiftTasks, giftTitle } from '../GiftTasks.tsx'
import { TaskNeed } from '../TaskNeed.tsx'
import { PinCard } from './PinCards.tsx'
import { asksBeside } from './room-model.ts'
import {
  roomTasksQuery,
  taskAction,
  taskBlockedReason,
  taskStateLabel,
  useTaskDetail,
  useTaskRefresh,
} from './task-queries.ts'

export function TaskAgent({ task, agents }: { task: TaskSummary; agents: AgentSummary[] }) {
  const agent = task.assignee ? agents.find((item) => item.id === task.assignee) : undefined
  if (!agent) return <span className="small muted">Unassigned</span>
  return (
    <span className="bold-task-agent" style={{ color: agentNameColor(agent) }}>
      <AgentGlyph agent={agent} size="xs" decorative />
      {agent.name}
    </span>
  )
}

type Action = 'unblock' | 'comment'

function TaskActionForm({
  task,
  action,
  onCancel,
}: {
  task: TaskSummary
  action: Action
  onCancel: () => void
}) {
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [sent, setSent] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const key = useRef(newId())
  const refresh = useTaskRefresh()
  const needsText = action === 'comment' && !text.trim()
  async function submit() {
    if (busy || needsText) return
    setBusy(true)
    setError(null)
    try {
      await taskAction(task.id, action, text, key.current)
      setSent(true)
      refresh()
    } catch (failure) {
      if (failure instanceof ApiError && failure.status >= 400 && failure.status < 500)
        key.current = newId()
      setError(
        failure instanceof ApiError && (failure.status === 401 || failure.status === 403)
          ? 'Pair this browser first.'
          : failure instanceof ApiError && failure.status === 409
            ? failure.message
            : `Couldn’t ${action} this task. Try again.`,
      )
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="bold-task-action-form">
      <label>
        {action === 'unblock' ? 'Note (optional)' : `Comment on ${task.title}`}
        <textarea
          value={text}
          rows={2}
          maxLength={2000}
          disabled={busy}
          onChange={(event) => setText(event.target.value)}
        />
      </label>
      {error && (
        <span className="bold-request-error" role="alert">
          {error}
        </span>
      )}
      {sent && (
        <span className="bold-task-sent" role="status">
          Sent — waiting for Hermes
        </span>
      )}
      <span className="row wrap">
        <button
          type="button"
          className="btn sm"
          disabled={busy || needsText || sent}
          onClick={() => void submit()}
        >
          {sent ? 'Sent' : busy ? 'Sending…' : action === 'unblock' ? 'Unblock' : 'Comment'}
        </button>
        <button type="button" className="btn sm ghost" disabled={busy || sent} onClick={onCancel}>
          Cancel
        </button>
      </span>
    </div>
  )
}

export function BlockedTaskCard({ task, agents }: { task: TaskSummary; agents: AgentSummary[] }) {
  const [action, setAction] = useState<Action | null>(null)
  const cardKey = `task:${task.id}`
  return (
    <PinCard
      pinKey={cardKey}
      since={task.updatedAt}
      label={`${task.need ? taskStateLabel(task) : 'Blocked task'}: ${task.title}`}
    >
      <div className="bold-request-head">
        <TaskAgent task={task} agents={agents} />
        <span className="bold-request-job">{task.key}</span>
      </div>
      <b className="bold-request-title">{unseen(task.title)}</b>
      {!task.need && <span>{taskBlockedReason(task)}</span>}
      {task.need ? (
        <TaskNeed task={task} agents={agents} />
      ) : action ? (
        <TaskActionForm task={task} action={action} onCancel={() => setAction(null)} />
      ) : (
        <span className="row wrap">
          {!task.readFirst && (
            <button type="button" className="btn sm" onClick={() => setAction('unblock')}>
              Unblock
            </button>
          )}
          <button type="button" className="btn sm ghost" onClick={() => setAction('comment')}>
            Comment
          </button>
        </span>
      )}
    </PinCard>
  )
}

/** The tasks that need the person, one card each; what one turn gave out and waits for their Start is one card together. */
export function TaskRequests({ tasks, agents }: { tasks: TaskSummary[]; agents: AgentSummary[] }) {
  return byGift(tasks).map((group) =>
    group.length > 1 ? (
      <PinCard
        key={giftKey(group)}
        pinKey={`task:${group[0]!.id}`}
        since={group[0]!.updatedAt}
        label={giftTitle(group.length)}
        count={group.length}
      >
        <GiftTasks tasks={group} agents={agents} />
      </PinCard>
    ) : (
      <BlockedTaskCard key={group[0]!.id} task={group[0]!} agents={agents} />
    ),
  )
}

export function RoomTaskRequests({
  roomId,
  agents,
  teamRoom,
}: {
  roomId: string
  agents: AgentSummary[]
  teamRoom: boolean
}) {
  const definition = useMemo(() => roomTasksQuery(roomId, teamRoom, true), [roomId, teamRoom])
  const tasks = useStreamQuery(definition).data?.tasks ?? []
  const approvals = useApprovals().data ?? []
  const blocked = tasks.filter(asksBeside(approvals))
  if (blocked.length === 0) return null
  return <TaskRequests tasks={blocked} agents={agents} />
}

function TaskSteps({ taskId }: { taskId: string }) {
  const detail = useTaskDetail(taskId)
  if (detail.isPending) return <span className="small muted">Reading steps…</span>
  if (detail.isError) return <span className="small muted">Couldn’t read its steps.</span>
  if (detail.data.steps.length === 0) return <span className="small muted">No steps yet.</span>
  return (
    <ul className="bold-task-steps" aria-label={`Steps for ${detail.data.title}`}>
      {detail.data.steps.map((step) => (
        <li key={step.id} data-done={step.done ? 'true' : 'false'}>
          <span aria-hidden="true">{step.done ? '✓' : '○'}</span>
          {step.text}
        </li>
      ))}
    </ul>
  )
}

function ThreadTask({ task, agents }: { task: TaskSummary; agents: AgentSummary[] }) {
  const [commenting, setCommenting] = useState(false)
  const [expanded, setExpanded] = useState(false)
  return (
    <article className="bold-thread-task" data-task-id={task.id}>
      <div className="bold-thread-task-head">
        <TaskAgent task={task} agents={agents} />
        <span className="bold-thread-task-state">{taskStateLabel(task)}</span>
        <span className="bold-thread-task-key">{task.key}</span>
      </div>
      <b>{task.title}</b>
      <button
        type="button"
        className="link"
        aria-expanded={expanded}
        onClick={() => setExpanded((open) => !open)}
      >
        {expanded ? 'Hide steps' : 'Show steps'}
      </button>
      {expanded && <TaskSteps taskId={task.id} />}
      {commenting ? (
        <TaskActionForm task={task} action="comment" onCancel={() => setCommenting(false)} />
      ) : (
        <button type="button" className="link" onClick={() => setCommenting(true)}>
          Comment
        </button>
      )}
    </article>
  )
}

/** The room's Hermes tasks in the thread. Tasks are not tied to a job yet (TaskSummary has no jobId). */
export function ThreadTasks({ roomId, agents }: { roomId: string; agents: AgentSummary[] }) {
  const definition = useMemo(() => roomTasksQuery(roomId, false), [roomId])
  const tasks = useStreamQuery(definition).data?.tasks ?? []
  if (tasks.length === 0) return null
  return (
    <section className="bold-thread-tasks" aria-labelledby="bold-thread-tasks-title">
      <h3 id="bold-thread-tasks-title">Hermes tasks</h3>
      <p className="small muted">Tasks are not tied to a job yet; these are for the whole room.</p>
      {tasks.map((task) => (
        <ThreadTask key={task.id} task={task} agents={agents} />
      ))}
    </section>
  )
}
