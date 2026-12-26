import type { AgentSummary, TaskDetail, TaskSummary } from '@score/contract'
import { useCallback, useEffect, useId, useState, type ReactNode } from 'react'
import { ApiError } from '../data/api.ts'
import { newId } from '../data/ids.ts'
import { agentDisplayName } from './bold-agents.ts'
import { unseen } from './code/code-words.ts'
import { OpeningText, partsOf, ScoreWords, useOpening } from './OpeningText.tsx'
import { taskAction, useTaskRefresh } from './room/task-queries.ts'
import { waitSentence } from './task-start/start-words.ts'
import { useMinute } from './task-start/use-minute.ts'

// Tasks with a tick each and one press for those that have it (RT.U5-6): the list that “Start several” opens, and the card of all
// that one turn gave out. Only what stands there with a tick is meant, and each as it stood there.

/** How it went: how many, and what was refused, each with the reason. */
export type Pressed = { action: TickAction; done: number; not: string[] }
export type TickAction = 'start' | 'complete' | 'leave'

/** All that its agent gets but Score’s own words. `onRead`: the version that stands before the person. */
function Words({
  task,
  agents,
  onRead,
}: {
  task: TaskSummary
  agents: readonly AgentSummary[]
  onRead: (read: TaskDetail) => void
}) {
  const detail = useOpening(task)
  const { data } = detail
  useEffect(() => {
    if (data) onRead(data)
  }, [data, onRead])
  return (
    <OpeningText
      several
      detail={detail}
      title={task.title}
      agents={agents}
      label={`All that the agent of ${task.key} gets`}
      failed="Couldn’t load the text, so it can’t be started here. Take its tick off, or cancel and open the list again."
    />
  )
}

export function TaskTicks({
  tasks,
  agents,
  label,
  texts,
  press,
  second,
  onPressed,
  beside,
}: {
  tasks: readonly TaskSummary[]
  agents: readonly AgentSummary[]
  label: string
  /** The whole text of each stands in the list, and only what was read is started. */
  texts: boolean
  press: { action: TickAction; words: (count: number) => string }
  /** Another thing to do with the ticked ones. */
  second?: { action: TickAction; words: (count: number) => string }
  onPressed: (how: Pressed) => void
  /** More buttons beside these. */
  beside?: (busy: boolean) => ReactNode
}) {
  const ids = useId()
  const now = useMinute()
  const [off, setOff] = useState<ReadonlySet<string>>(new Set())
  const [busy, setBusy] = useState(false)
  /** Each as the person has it before them. */
  const [read, setRead] = useState<Readonly<Record<string, TaskDetail>>>({})
  const note = useCallback((one: TaskDetail) => setRead((old) => ({ ...old, [one.id]: one })), [])
  const refresh = useTaskRefresh()
  const ticked = tasks.filter(({ id }) => !off.has(id))
  const allRead = !texts || ticked.every(({ id }) => read[id] !== undefined)

  async function send(action: TickAction) {
    if (busy) return
    setBusy(true)
    const not: string[] = []
    for (const task of ticked) {
      const seen = action === 'start' ? read[task.id]?.updatedAt : task.updatedAt
      try {
        await taskAction(task.id, action, undefined, newId(), task.column, seen)
      } catch (failure) {
        const why = failure instanceof ApiError ? failure.message : 'The connection broke off.'
        not.push(`${task.key} ${task.title}: ${why}`)
      }
    }
    setBusy(false)
    onPressed({ action, done: ticked.length - not.length, not })
    refresh()
  }

  return (
    <>
      <ul className="bold-ticks" aria-label={label}>
        {tasks.map((task) => {
          const agent = agents.find(({ id }) => id === task.assignee)
          const then = texts && task.start ? waitSentence(task.start, now) : null
          return (
            <li key={task.id} data-task={task.id}>
              <input
                type="checkbox"
                id={`${ids}-${task.id}`}
                checked={!off.has(task.id)}
                disabled={busy}
                onChange={(event) => {
                  const next = new Set(off)
                  if (event.target.checked) next.delete(task.id)
                  else next.add(task.id)
                  setOff(next)
                }}
              />
              <label htmlFor={`${ids}-${task.id}`}>
                {task.key} {unseen(task.title)}
                {agent && ` · ${agentDisplayName(agent)}`}
              </label>
              {then && <span className="bold-ticks-then">After your Start: {then}.</span>}
              {texts && <Words task={task} agents={agents} onRead={note} />}
            </li>
          )
        })}
      </ul>
      {texts && (
        <ScoreWords
          openings={tasks.flatMap(({ id, key }) =>
            read[id] ? [{ key, parts: partsOf(read[id]) }] : [],
          )}
        />
      )}
      <span className="bold-need-do">
        <button
          type="button"
          className="btn sm primary"
          disabled={busy || ticked.length === 0 || !allRead}
          onClick={() => void send(press.action)}
        >
          {busy ? 'Sending…' : press.words(ticked.length)}
        </button>
        {second && (
          <button
            type="button"
            className="btn sm ghost"
            disabled={busy || ticked.length === 0}
            onClick={() => void send(second.action)}
          >
            {second.words(ticked.length)}
          </button>
        )}
        {beside?.(busy)}
      </span>
    </>
  )
}

export function PressedLine({ said, words }: { said: Pressed | null; words: string }) {
  return (
    <>
      {said && said.done > 0 && <span role="status">{words}</span>}
      {said && said.not.length > 0 && (
        <span className="bold-request-error" role="alert">
          {said.not.join(' ')}
        </span>
      )}
    </>
  )
}
