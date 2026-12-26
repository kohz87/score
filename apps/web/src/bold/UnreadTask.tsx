import type { AgentSummary, TaskSummary } from '@score/contract'
import { useState } from 'react'
import { useStartWork } from './home/use-start-work.ts'
import { useOpening } from './OpeningText.tsx'
import { Said, WholeText } from './TaskNeed.tsx'
import { startButtons } from './task-start/start-words.ts'
import { useMinute } from './task-start/use-minute.ts'

/** Work in To do that asks for nothing any more, and that nobody has read (`readFirst`): Start stands below its whole text. */
export function UnreadTask({ task, agents }: { task: TaskSummary; agents: AgentSummary[] }) {
  return task.readFirst && !task.need && task.column === 'planned' ? (
    <Unread {...{ task, agents }} />
  ) : null
}

function Unread({ task, agents }: { task: TaskSummary; agents: AgentSummary[] }) {
  const now = useMinute()
  const [said, setSaid] = useState<string | null>(null)
  const detail = useOpening(task)
  const start = useStartWork(task, setSaid, () => void detail.refetch())
  // One that has its Start already only waits for its time or another task.
  const buttons = startButtons(task, now).filter(
    ({ action }) => action === 'start_now' || !task.start?.wanted,
  )
  return (
    <div
      className="bold-need"
      data-protected="flex"
      role="group"
      aria-label="Nobody has started it yet"
    >
      <p className="bold-need-why">
        Nobody has started it yet, and not all that its agent gets is from you. Read it before you
        start it.
      </p>
      <WholeText {...{ task, agents, detail }} />
      {task.assignee !== null && buttons.length > 0 && (
        <span className="bold-need-do">
          {buttons.map(({ action, label }, index) => (
            <button
              key={action}
              type="button"
              className={index === 0 ? 'btn sm' : 'btn sm ghost'}
              disabled={start.busy || !detail.data}
              onClick={() => void start.start(detail.data!.updatedAt, action)}
            >
              {start.busy && index === 0 ? 'Starting…' : label}
            </button>
          ))}
        </span>
      )}
      <Said sent={said} error={start.error} />
    </div>
  )
}
