import { MOST_TASKS_BEFORE, type TaskSummary } from '@score/contract'
import { useId, useState } from 'react'

const SHOWN = 30

/** Several tasks out of the board's, found by their number or their words. */
export function TaskPicker({
  tasks,
  picked,
  onPick,
}: {
  tasks: readonly TaskSummary[]
  picked: readonly string[]
  onPick: (ids: string[]) => void
}) {
  const id = useId()
  const [text, setText] = useState('')
  const words = text.trim().toLowerCase()
  const found = tasks.filter(({ key, title }) => `${key} ${title}`.toLowerCase().includes(words))
  const full = picked.length >= MOST_TASKS_BEFORE
  return (
    <div className="bold-ts-picker">
      {picked.length > 0 && (
        <ul className="bold-ts-picked" aria-label="It waits for">
          {picked.map((one) => {
            const task = tasks.find((item) => item.id === one)
            const name = task ? `${task.key} ${task.title}` : 'A task that is gone'
            return (
              <li key={one}>
                <span title={name}>{name}</span>
                <button
                  type="button"
                  aria-label={`Don’t wait for ${name}`}
                  onClick={() => onPick(picked.filter((other) => other !== one))}
                >
                  ×
                </button>
              </li>
            )
          })}
        </ul>
      )}
      <label htmlFor={id} className="bold-tb-sr">
        Find a task
      </label>
      <input
        id={id}
        type="search"
        className="bold-tb-field"
        value={text}
        placeholder="Find a task by its name or number"
        autoComplete="off"
        onChange={(event) => setText(event.target.value)}
        // Enter looks for a task here; it doesn't send the form around it.
        onKeyDown={(event) => event.key === 'Enter' && event.preventDefault()}
      />
      <ul className="bold-ts-found" aria-label="Tasks to wait for">
        {found.slice(0, SHOWN).map((task) => {
          const on = picked.includes(task.id)
          return (
            <li key={task.id}>
              <label>
                <input
                  type="checkbox"
                  checked={on}
                  disabled={!on && full}
                  onChange={() =>
                    onPick(on ? picked.filter((one) => one !== task.id) : [...picked, task.id])
                  }
                />
                <span className="bold-ts-key">{task.key}</span>
                <span className="bold-ts-name">{task.title}</span>
              </label>
            </li>
          )
        })}
      </ul>
      {found.length === 0 && (
        <p className="bold-tb-hint" role="status">
          {tasks.length ? 'No open task with these words.' : 'There is no other open task.'}
        </p>
      )}
      {found.length > SHOWN && (
        <p className="bold-tb-hint">{found.length - SHOWN} more. Type a word to find one.</p>
      )}
      {full && <p className="bold-tb-hint">That is the most: {MOST_TASKS_BEFORE} tasks.</p>}
    </div>
  )
}
