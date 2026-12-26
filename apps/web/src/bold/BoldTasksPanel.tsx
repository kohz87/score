import type { AgentSummary, TaskSummary } from '@score/contract'
import { useEffect, useId, useState } from 'react'
import { Link } from 'react-router'
import { agentDisplayName } from './bold-agents.ts'
import {
  elapsedLabel,
  isFinished,
  placeOf,
  placeTitle,
  progressPercent,
  taskChat,
} from './bold-tasks-model.ts'
import { useTaskDetail } from './room/task-queries.ts'
import { unseen } from './code/code-words.ts'
import { TaskResult } from './BoldTaskResult.tsx'
import { UnreadTask } from './UnreadTask.tsx'
import { ArchiveBox, TaskEditForm, TaskMoves } from './BoldTaskEdit.tsx'
import { AgentTag } from './BoldTasksCards.tsx'
import { NeedsBlock } from './BoldTasksNeeds.tsx'
import { agentOf, roomName, type Lookup } from './bold-tasks-page-model.ts'
import { gaveOutWords } from './task-start/start-words.ts'
import { TaskStartSection } from './task-start/TaskStartSection.tsx'
import { useMinute } from './task-start/use-minute.ts'
import type { TaskMover } from './use-task-mover.ts'
import { useTaskPost } from './use-task-post.ts'

function CommentBox({ task, agent }: { task: TaskSummary; agent: AgentSummary | undefined }) {
  const [text, setText] = useState('')
  const post = useTaskPost(task.id, 'comment')
  const id = useId()
  async function submit() {
    if (!text.trim()) return
    if (await post.run(text)) setText('')
  }
  return (
    <form
      className="bold-tb-comment-form"
      onSubmit={(event) => {
        event.preventDefault()
        void submit()
      }}
    >
      <label htmlFor={id}>Add a comment for {agent ? agentDisplayName(agent) : 'the team'}</label>
      <span className="bold-tb-comment-row">
        <input
          id={id}
          type="text"
          value={text}
          maxLength={2000}
          disabled={post.busy}
          placeholder="Something to know"
          onChange={(event) => setText(event.target.value)}
        />
        <button type="submit" className="btn sm ghost" disabled={post.busy || !text.trim()}>
          Comment
        </button>
      </span>
      {task.by === 'score' && (
        <span className="bold-tb-empty">A comment alone starts nothing.</span>
      )}
      {post.sent && !post.error && <span role="status">Sent</span>}
      {post.error && (
        <span className="bold-request-error" role="alert">
          {post.error}
        </span>
      )}
    </form>
  )
}

const when = (at: string) =>
  new Date(at).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })

export function TaskPanel({
  task,
  tasks,
  lookup,
  mover,
  words,
  when: choosing,
  onWhen,
  onClose,
  onArchived,
}: {
  task: TaskSummary
  /** Every task on the board, to name the ones this one waits for. */
  tasks: TaskSummary[]
  lookup: Lookup
  mover: TaskMover
  /** Opened to say what should change. */
  words: boolean
  /** The person chooses when it starts. */
  when: boolean
  onWhen: (on: boolean) => void
  onClose: () => void
  onArchived: () => void
}) {
  const detailQuery = useTaskDetail(task.id)
  const detail = detailQuery.data
  // Changed since it was read, here or anywhere else: its words are read again.
  const { refetch } = detailQuery
  const read = detail?.updatedAt
  useEffect(() => {
    if (read !== undefined && read < task.updatedAt) void refetch()
  }, [read, task.updatedAt, refetch])
  const [editing, setEditing] = useState(false)
  const agent = agentOf(lookup, task.assignee)
  const reviewer = agentOf(lookup, task.reviewer)
  const percent = progressPercent(task)
  const time = elapsedLabel(task)
  const chat = taskChat(task, lookup.agents)
  const gave = gaveOutWords(task, useMinute())
  // Of a task Score keeps "When it starts" says it.
  const waitsFor = (task.start ? [] : (detail?.dependsOn ?? [])).flatMap((id) => {
    const other = tasks.find((item) => item.id === id)
    return other && other.column !== 'done' ? [other] : []
  })
  return (
    <div className="bold-tb-panel-body">
      <span className="bold-tb-panel-top">
        <span>
          {task.key} · {task.by === 'score' ? 'Score' : 'Hermes'}: {task.hermesStatus}
        </span>
        <button
          type="button"
          className="bold-tb-close"
          aria-label="Close task details"
          onClick={onClose}
        >
          ×
        </button>
      </span>
      {editing && detail ? (
        <TaskEditForm detail={detail} agents={lookup.agents} onDone={() => setEditing(false)} />
      ) : (
        <>
          <h2>{unseen(task.title)}</h2>
          <span className="bold-tb-actions">
            <button
              type="button"
              className="btn sm"
              disabled={!detail}
              onClick={() => setEditing(true)}
            >
              Edit
            </button>
          </span>
        </>
      )}
      {task.by === 'score' && task.column === 'done' && (
        <TaskResult task={task} agents={lookup.agents} chat={chat} />
      )}
      <dl className="bold-tb-facts">
        <dt>Room</dt>
        <dd>
          {task.roomId && chat ? <Link to={chat}>{roomName(lookup, task.roomId)}</Link> : 'No room'}
        </dd>
        <dt>Doing it</dt>
        <dd>
          <AgentTag agent={agent} />
        </dd>
        <dt>Reviewer</dt>
        <dd>{reviewer ? <AgentTag agent={reviewer} /> : 'None'}</dd>
        <dt>Place</dt>
        <dd>
          {placeTitle(placeOf(task))}
          {task.column === 'in_review' && (isFinished(task) ? ' · finished' : ' · in review')}
        </dd>
        {waitsFor.length > 0 && (
          <>
            <dt>Waits for</dt>
            <dd>{waitsFor.map((other) => `${other.key} ${other.title}`).join(', ')}</dd>
          </>
        )}
        {time && (
          <>
            <dt>Time</dt>
            <dd>{time}</dd>
          </>
        )}
      </dl>
      {percent !== null && (
        <span
          className="bold-tb-progress"
          role="progressbar"
          aria-label={`Progress on ${task.title}`}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percent}
        >
          <span style={{ width: `${percent}%` }} />
        </span>
      )}
      {gave && <p className="bold-ts-line">{gave}</p>}
      <NeedsBlock
        {...{ task, detail, chat, words }}
        agents={lookup.agents}
        onWhen={task.start && !choosing ? () => onWhen(true) : undefined}
      />
      <UnreadTask task={task} agents={lookup.agents} />
      <TaskStartSection
        {...{ task, detail, tasks }}
        agents={lookup.agents}
        editing={choosing}
        onEditing={onWhen}
      />
      <TaskMoves task={task} mover={mover} />
      <section className="bold-tb-section" aria-label="Steps">
        <h3>Steps</h3>
        {detailQuery.isPending && <p className="bold-tb-empty">Reading steps…</p>}
        {detailQuery.isError && <p className="bold-tb-empty">Couldn’t read its steps.</p>}
        {detail && detail.steps.length === 0 && <p className="bold-tb-empty">No steps yet.</p>}
        {detail && detail.steps.length > 0 && (
          <ul className="bold-tb-steps">
            {detail.steps.map((step) => (
              <li key={step.id} data-done={step.done ? 'true' : 'false'}>
                <span className="bold-tb-box" aria-hidden="true">
                  {step.done ? '✓' : ''}
                </span>
                <span>{step.text}</span>
                <span className="bold-tb-sr">{step.done ? 'done' : 'not done'}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
      <section className="bold-tb-section" aria-label="Comments">
        <h3>Comments</h3>
        {detail?.activity.map((entry, index) => {
          const who = agentOf(lookup, entry.agentId)
          return (
            <div className="bold-tb-comment" key={`${entry.at}-${index}`}>
              <span>
                <strong>
                  {who
                    ? agentDisplayName(who)
                    : entry.agentId === null && task.by === 'score'
                      ? 'Score'
                      : 'You'}
                </strong>{' '}
                · {when(entry.at)}
              </span>
              <span>{entry.text}</span>
            </div>
          )
        })}
        {detail && detail.activity.length === 0 && (
          <p className="bold-tb-empty">No comments yet.</p>
        )}
        <CommentBox task={task} agent={agent} />
      </section>
      <ArchiveBox taskId={task.id} onArchived={onArchived} />
    </div>
  )
}
