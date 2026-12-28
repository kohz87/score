import { useState } from 'react'
import { settingProblem } from '../setting-problem.ts'
import { AddCommand } from './AddCommand.tsx'
import { addGoalCommand, useGoalCommands } from './goal-commands-queries.ts'
import { GONE } from './long-work-model.ts'
import { ReadWindow } from './ReadWindow.tsx'
import './long-work.css'

const RUNS =
  'Score runs such a command itself, with nobody asked. The agents can change the code it runs, so this also allows what they write.'

/** The commands for goals, for each folder this agent works in. `onAdd` null: only on a computer. */
export function GoalCommandList({
  agentId,
  onAdd,
}: {
  agentId: string
  onAdd: (() => void) | null
}) {
  const { read, remove } = useGoalCommands(agentId)
  const list = read.data?.commands
  const problem = remove.error ?? (list ? null : read.error)
  return (
    <section className="bold-lw-goals" aria-label="For goals">
      <h3>For goals</h3>
      <p className="small muted">
        Score runs these itself after each round of a goal, where “Done when” names them. The list
        belongs to the project, whichever agent works on it.
      </p>
      {list && list.length > 0 && (
        <ul className="bold-lw-commands">
          {list.map(({ id, command, folder }) => (
            <li key={id}>
              <div>
                <code>{command}</code>
                <span className="small muted">{folder}</span>
              </div>
              <button
                type="button"
                className="btn sm"
                aria-label={`Remove ${command} for goals`}
                disabled={remove.isPending}
                onClick={() => remove.mutate(id)}
              >
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}
      {list?.length === 0 && <p className="muted">Nothing yet.</p>}
      {problem && <p role="alert">{settingProblem(problem, GONE).text}</p>}
      {onAdd && list && (
        <div className="bold-lw-acts">
          <button type="button" className="btn" onClick={onAdd}>
            Add one for goals
          </button>
        </div>
      )}
    </section>
  )
}

export function AddGoalCommand({
  agentId,
  folder,
  onAdded,
  onClose,
  onBack,
}: {
  agentId: string
  /** Only this one: that of the goal. */
  folder?: string
  onAdded?: (command: string) => void
  onClose: () => void
  onBack: () => void
}) {
  const { read, keep } = useGoalCommands(agentId)
  return (
    <AddCommand
      title="Add a command for goals"
      folders={folder === undefined ? (read.data?.folders ?? []) : [folder]}
      note={RUNS}
      add={async (command) => {
        keep(await addGoalCommand(agentId, command))
        onAdded?.(command.command)
      }}
      {...{ onClose, onBack }}
    />
  )
}

/** From the card of a goal: the list, and one more for the project it works on. */
export function GoalCommandsWindow(props: {
  agentId: string
  folder: string
  phone: boolean
  onAdded: (command: string) => void
  onClose: () => void
}) {
  const { agentId, folder, phone, onAdded, onClose } = props
  const [adding, setAdding] = useState(false)
  if (adding)
    return (
      <AddGoalCommand
        {...{ agentId, folder, onClose }}
        onAdded={(command) => {
          onAdded(command)
          onClose()
        }}
        onBack={() => setAdding(false)}
      />
    )
  return (
    <ReadWindow title="Commands Score may run" wide onClose={onClose}>
      <GoalCommandList agentId={agentId} onAdd={phone ? null : () => setAdding(true)} />
      {phone && <p className="small muted">You can add commands on a computer.</p>}
    </ReadWindow>
  )
}
