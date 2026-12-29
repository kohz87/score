import type { AgentSummary, TaskSummary } from '@score/contract'
import { useId, useState } from 'react'
import { isFinished } from './bold-tasks-model.ts'
import { requestPlace } from './room/press-guard.ts'
import { PressedLine, TaskTicks, type Pressed } from './TaskTicks.tsx'
import './task-need.css'

// One press for several tasks (RT.U5-6): start those that wait for the person's Start, or close those that are finished.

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
  const words = KINDS[kind]
  const [listed, setListed] = useState<TaskSummary[] | null>(null)
  const [said, setSaid] = useState<Pressed | null>(null)
  const id = useId()
  const waiting = tasks.filter(words.has)
  if (waiting.length < 2 && !listed && !said) return null
  return (
    <div
      ref={requestPlace(`${listed ? 'several' : 'ask-several'}:${id}`)}
      className="bold-several"
      data-protected="flex"
    >
      {listed ? (
        <TaskTicks
          {...{ agents, tasks: listed, label: words.label, texts: kind === 'start' }}
          press={{ action: kind, words: words.press }}
          onPressed={(how) => {
            setSaid(how)
            setListed(null)
          }}
          beside={(busy) => (
            <button
              type="button"
              className="btn sm ghost"
              disabled={busy}
              onClick={() => setListed(null)}
            >
              Cancel
            </button>
          )}
        />
      ) : (
        waiting.length > 1 && (
          <button
            type="button"
            className="btn sm ghost"
            onClick={() => {
              setSaid(null)
              setListed(waiting)
            }}
          >
            {words.open(waiting.length)}
          </button>
        )
      )}
      <PressedLine said={said} words={words.done(said?.done ?? 0)} />
    </div>
  )
}
