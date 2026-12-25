import type { AgentSummary, TaskSummary } from '@score/contract'
import { useId, useState } from 'react'
import { ApiError } from '../data/api.ts'
import { newId } from '../data/ids.ts'
import { agentDisplayName } from './bold-agents.ts'
import { isFinished } from './bold-tasks-model.ts'
import { unseen } from './code/code-words.ts'
import { taskAction, useTaskRefresh } from './room/task-queries.ts'
import './task-need.css'

// One press for several tasks (RT.U5-6): start those that wait for the person's Start, or close those that are finished. Only what
// stands in the list with a tick is meant, and each as it stood there.

const KINDS = {
  start: {
    has: (task: TaskSummary) => task.need?.kind === 'start',
    open: (count: number) => `Start several (${count})`,
    label: 'Tasks that wait for your Start',
    press: (count: number) => `Start ${count}`,
    done: (count: number) => `Started ${count}.`,
  },
  complete: {
    has: isFinished,
    open: (count: number) => `Close finished ones (${count})`,
    label: 'Finished tasks',
    press: (count: number) => `Close ${count}`,
    done: (count: number) => `Closed ${count}.`,
  },
} as const
type Kind = keyof typeof KINDS

/** The list is what stood there when it was opened: nothing that comes later is started or closed with it. */
export function SeveralTasks({
  kind,
  tasks,
  agents,
}: {
  kind: Kind
  tasks: readonly TaskSummary[]
  agents: readonly AgentSummary[]
}) {
  const ids = useId()
  const words = KINDS[kind]
  const [listed, setListed] = useState<TaskSummary[] | null>(null)
  const [off, setOff] = useState<ReadonlySet<string>>(new Set())
  const [busy, setBusy] = useState(false)
  const [said, setSaid] = useState<{ done: number; not: string[] } | null>(null)
  const refresh = useTaskRefresh()
  const waiting = tasks.filter(words.has)
  const ticked = (listed ?? []).filter(({ id }) => !off.has(id))

  async function press() {
    if (busy) return
    setBusy(true)
    const not: string[] = []
    for (const task of ticked) {
      try {
        await taskAction(task.id, kind, undefined, newId(), task.column, task.updatedAt)
      } catch (failure) {
        const why = failure instanceof ApiError ? failure.message : 'The connection broke off.'
        not.push(`${task.key} ${task.title}: ${why}`)
      }
    }
    setSaid({ done: ticked.length - not.length, not })
    setListed(null)
    setBusy(false)
    refresh()
  }

  if (waiting.length < 2 && !listed && !said) return null
  return (
    <div className="bold-several" data-protected="flex">
      {listed ? (
        <>
          <ul aria-label={words.label}>
            {listed.map((task) => {
              const agent = agents.find(({ id }) => id === task.assignee)
              return (
                <li key={task.id}>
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
                </li>
              )
            })}
          </ul>
          <span className="bold-need-do">
            <button
              type="button"
              className="btn sm primary"
              disabled={busy || ticked.length === 0}
              onClick={() => void press()}
            >
              {busy ? 'Sending…' : words.press(ticked.length)}
            </button>
            <button
              type="button"
              className="btn sm ghost"
              disabled={busy}
              onClick={() => setListed(null)}
            >
              Cancel
            </button>
          </span>
        </>
      ) : (
        waiting.length > 1 && (
          <button
            type="button"
            className="btn sm ghost"
            onClick={() => {
              setOff(new Set())
              setSaid(null)
              setListed(waiting)
            }}
          >
            {words.open(waiting.length)}
          </button>
        )
      )}
      {said && said.done > 0 && <span role="status">{words.done(said.done)}</span>}
      {said && said.not.length > 0 && (
        <span className="bold-request-error" role="alert">
          {said.not.join(' ')}
        </span>
      )}
    </div>
  )
}
