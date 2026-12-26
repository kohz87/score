import { NOTHING_WRITTEN, type AgentSummary, type TaskSummary } from '@score/contract'
import { useEffect, useId, useRef, useState } from 'react'
import { Link } from 'react-router'
import { Markdown } from '../routes/chat/Markdown.tsx'
import { agentDisplayName } from './bold-agents.ts'
import { useJobResults } from './bold-results-queries.ts'
import { fileRows, viewerLink } from './chats/files-model.ts'
import { taskAction, useTaskRefresh } from './room/task-queries.ts'
import { useTaskPost } from './use-task-post.ts'

const MOST_FILES = 8

/** Its result was seen: the quiet mark goes. Told once; when that fails the mark stays, and the next look tells it again. */
function useOpened(task: TaskSummary) {
  const told = useRef(false)
  const refresh = useTaskRefresh()
  useEffect(() => {
    if (!task.resultNew || told.current) return
    told.current = true
    void taskAction(task.id, 'opened').then(refresh, () => undefined)
  })
}

/** A done task of Score's: what came out, then the one box to have it changed (RT.U5-6). Nothing here has to be pressed. */
export function TaskResult({
  task,
  agents,
  chat,
}: {
  task: TaskSummary
  agents: AgentSummary[]
  /** The task's own chat; none for a task of nobody. */
  chat: string | null
}) {
  useOpened(task)
  const id = useId()
  const [text, setText] = useState('')
  const change = useTaskPost(task.id, 'request_changes')
  const { results } = useJobResults(task.jobId ?? null)
  const nameOf = (agentId: string) => {
    const agent = agents.find((one) => one.id === agentId)
    return agent ? agentDisplayName(agent) : agentId
  }
  const files = fileRows(results, (agentId) => `${nameOf(agentId)}’s screen`)
  const search = chat?.split('?')[1] ?? ''
  const still = change.busy || change.sent
  return (
    <section className="bold-tb-section bold-tb-result" aria-label="Result">
      <h3>Result</h3>
      {task.note?.trim() ? (
        <div className="bold-tb-result-text">
          <Markdown text={task.note} />
        </div>
      ) : (
        <p className="bold-tb-empty">{NOTHING_WRITTEN}</p>
      )}
      {files.length > 0 && task.jobId && (
        <ul className="bold-tb-result-files" aria-label="Files and links">
          {files.slice(0, MOST_FILES).map((file) => (
            <li key={file.key}>
              <Link to={viewerLink(search, task.jobId!, file.tab, file.file)} title={file.title}>
                {file.name}
              </Link>
            </li>
          ))}
          {files.length > MOST_FILES && <li>{files.length - MOST_FILES} more in its chat</li>}
        </ul>
      )}
      {chat && (
        <Link className="bold-tb-result-chat" to={chat}>
          Open its chat
        </Link>
      )}
      {!task.readFirst && (
        <form
          className="bold-tb-comment-form"
          onSubmit={(event) => {
            event.preventDefault()
            if (text.trim()) void change.run(text)
          }}
        >
          <label htmlFor={id}>Ask for a change: its agent goes on where it stopped</label>
          <textarea
            id={id}
            className="bold-tb-field"
            rows={2}
            maxLength={2000}
            value={text}
            disabled={still}
            onChange={(event) => setText(event.target.value)}
          />
          <span className="bold-tb-actions">
            <button type="submit" className="btn sm" disabled={still || !text.trim()}>
              {change.busy ? 'Sending…' : 'Ask for a change'}
            </button>
          </span>
          {change.sent && <span role="status">Sent. It goes on when its agent is free.</span>}
          {change.error && (
            <span className="bold-request-error" role="alert">
              {change.error}
            </span>
          )}
        </form>
      )}
    </section>
  )
}
