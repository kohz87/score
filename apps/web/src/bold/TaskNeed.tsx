import {
  NEED_BUTTONS,
  TASK_BUTTONS,
  type AgentSummary,
  type TaskButton,
  type TaskNeedKind,
  type TaskSummary,
} from '@score/contract'
import { useQuery } from '@tanstack/react-query'
import { useEffect, useId, useRef, useState } from 'react'
import { agentDisplayName } from './bold-agents.ts'
import { workers } from './bold-task-edit-model.ts'
import { unseen } from './code/code-words.ts'
import { taskNote, taskRefusal } from './direct-only.ts'
import { useStartWork } from './home/use-start-work.ts'
import { readTask, taskDetailKey } from './room/task-queries.ts'
import { useTaskNeed } from './use-task-need.ts'
import './task-need.css'

// What a task needs from the person, with the buttons for exactly that (RT.U5-6): the same block in the details and in the bell.

const BOX: Partial<Record<TaskNeedKind, string>> = {
  question: 'Your answer',
  partly: 'What should change',
  unclear: 'What should change',
  check: 'What should change, if anything',
}
const SENT: Partial<Record<TaskButton, string>> = {
  complete: 'It is done.',
  leave: 'It is back in To do.',
}
const WORDS: ReadonlySet<TaskButton> = new Set(['answer', 'request_changes'])

type Props = {
  task: TaskSummary
  agents: AgentSummary[]
  /** The person came to write: the box takes the keyboard. */
  words?: boolean
}

/** Null when it needs nothing that these buttons could give, such as an approval. */
export function TaskNeed(props: Props) {
  const { need } = props.task
  if (!need) return null
  return need.kind === 'start' ? <AsksStart {...props} /> : <Asks {...props} />
}

function Said({ sent, error }: { sent: string | null; error: string | null }) {
  return (
    <>
      {sent && <span role="status">{sent}</span>}
      {error && (
        <span className="bold-request-error" role="alert">
          {error}
        </span>
      )}
    </>
  )
}

/** The whole text of the task stands above Start, and what is started is that text. */
function AsksStart({ task, agents }: Props) {
  const need = useTaskNeed(task)
  const [said, setSaid] = useState<string | null>(null)
  const detail = useQuery({
    queryKey: [...taskDetailKey(task.id), task.updatedAt],
    queryFn: ({ signal }) => readTask(task.id, signal),
    retry: false,
  })
  const start = useStartWork(task, setSaid, () => void detail.refetch())
  const agent = agents.find(({ id }) => id === task.assignee)
  const who = agent ? agentDisplayName(agent) : 'its agent'
  const still = start.busy || need.busy !== null || need.sent !== null
  return (
    <div className="bold-need" data-protected="flex">
      <p>{task.need!.why}</p>
      <div
        className="bold-need-text"
        role="region"
        aria-label={`All that ${who} gets`}
        tabIndex={0}
      >
        {detail.data
          ? unseen(detail.data.body.trim() || 'Only the title. There is no more text.')
          : detail.isError
            ? 'Couldn’t load the text. Close this and open it again.'
            : 'Loading the text…'}
      </div>
      <span className="bold-need-do">
        <button
          type="button"
          className="btn sm"
          disabled={still || !detail.data}
          onClick={() => void start.start(detail.data!.updatedAt)}
        >
          {start.busy ? 'Starting…' : TASK_BUTTONS.start}
        </button>
        <button
          type="button"
          className="btn sm ghost"
          disabled={still}
          onClick={() => void need.act('leave')}
        >
          {TASK_BUTTONS.leave}
        </button>
      </span>
      <Said sent={said ?? (need.sent && SENT[need.sent]!)} error={start.error ?? need.error} />
    </div>
  )
}

function Asks({ task, agents, words = false }: Props) {
  const id = useId()
  const { kind, why, choices } = task.need!
  const { act, busy, sent, error } = useTaskNeed(task)
  const [text, setText] = useState('')
  const [giving, setGiving] = useState(false)
  const [to, setTo] = useState('')
  const field = useRef<HTMLTextAreaElement>(null)
  // After the sheet, which takes the focus as it opens.
  useEffect(() => {
    if (!words) return
    const timer = setTimeout(() => field.current?.focus())
    return () => clearTimeout(timer)
  }, [words])
  const still = busy !== null || sent !== null
  const said = task.note?.trim()
  const others = workers(agents).filter((agent) => agent.id !== task.assignee)
  return (
    <div className="bold-need" data-protected="flex">
      <p>{why}</p>
      {said && said !== why && <p className="bold-need-said">{said}</p>}
      {choices.length > 0 && (
        <span className="bold-need-do" role="group" aria-label="Its suggestions">
          {choices.map((choice) => (
            <button
              key={choice}
              type="button"
              className="btn sm ghost bold-need-choice"
              disabled={still}
              onClick={() => void act('answer', choice)}
            >
              {choice}
            </button>
          ))}
        </span>
      )}
      {BOX[kind] && (
        <>
          <label htmlFor={`${id}-words`} className="bold-need-label">
            {choices.length > 0 ? 'Or write your own answer' : BOX[kind]}
          </label>
          <textarea
            ref={field}
            id={`${id}-words`}
            rows={2}
            maxLength={2000}
            value={text}
            disabled={still}
            onChange={(event) => setText(event.target.value)}
          />
        </>
      )}
      <span className="bold-need-do">
        {NEED_BUTTONS[kind].map((button, index) => (
          <button
            key={button}
            type="button"
            className={index === 0 ? 'btn sm' : 'btn sm ghost'}
            aria-expanded={button === 'give' ? giving : undefined}
            disabled={still || (WORDS.has(button) && !text.trim())}
            onClick={() => {
              if (button === 'give') setGiving((open) => !open)
              else if (button !== 'start') void act(button, WORDS.has(button) ? text : '')
            }}
          >
            {busy === button ? 'Sending…' : TASK_BUTTONS[button]}
          </button>
        ))}
      </span>
      {giving && (
        <span className="bold-need-do">
          <select
            aria-label="Who does it instead"
            value={to}
            disabled={still}
            onChange={(event) => setTo(event.target.value)}
          >
            <option value="">Choose an agent</option>
            {others.map((agent) => (
              <option key={agent.id} value={agent.id} disabled={taskRefusal(agent) !== null}>
                {agentDisplayName(agent)}
                {taskNote(agent)}
              </option>
            ))}
          </select>
          <button
            type="button"
            className="btn sm"
            disabled={still || !to}
            onClick={() => void act('give', '', to)}
          >
            {busy === 'give' ? 'Sending…' : 'Give and start'}
          </button>
        </span>
      )}
      <Said
        sent={sent && (SENT[sent] ?? 'Sent. It goes on when its agent is free.')}
        error={error}
      />
    </div>
  )
}
