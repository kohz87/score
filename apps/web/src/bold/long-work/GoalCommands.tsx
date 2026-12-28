import type { GoalCommands } from '@score/contract'
import { useState } from 'react'
import { settingProblem } from '../setting-problem.ts'
import { AddCommand } from './AddCommand.tsx'
import { addGoalCommand, useGoalCommands } from './goal-commands-queries.ts'
import { GONE } from './long-work-model.ts'
import { ReadWindow } from './ReadWindow.tsx'
import './long-work.css'

const RUNS =
  'Score runs such a command itself, with nobody asked. The agents can change the code it runs, so this also allows what they write.'

export type GoalCommandKind = GoalCommands['commands'][number]['runs']
const KINDS: { runs: GoalCommandKind; title: string; says: string; add: string }[] = [
  {
    runs: 'check',
    title: 'For “Done when” of goals',
    says: 'Score runs these itself after each round of a goal, where “Done when” names them.',
    add: 'Add one for goals',
  },
  {
    runs: 'start',
    title: 'Before a goal starts',
    says: 'Score runs these itself in the goal’s copy, in this order: at the start, and after a round that changed the lock file. Such as what makes files that Git ignores. Each has 15 minutes; after one that takes longer, none runs again for that goal unless you change the list.',
    add: 'Add one before the start',
  },
]

/** The commands for goals, for each folder this agent works in. `onAdd` null: only on a computer. */
export function GoalCommandList({
  agentId,
  onAdd,
}: {
  agentId: string
  onAdd: ((runs: GoalCommandKind) => void) | null
}) {
  const { read, remove } = useGoalCommands(agentId)
  const problem = remove.error ?? (read.data ? null : read.error)
  return (
    <>
      {KINDS.map(({ runs, title, says, add }) => {
        const list = read.data?.commands.filter((one) => one.runs === runs)
        return (
          <section key={runs} className="bold-lw-goals" aria-label={title}>
            <h3>{title}</h3>
            <p className="small muted">{says}</p>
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
                      aria-label={`Remove ${command} ${runs === 'check' ? 'for goals' : 'before the start'}`}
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
            {onAdd && list && (
              <div className="bold-lw-acts">
                <button type="button" className="btn" onClick={() => onAdd(runs)}>
                  {add}
                </button>
              </div>
            )}
          </section>
        )
      })}
      <p className="small muted">
        Both lists belong to the project, whichever agent works on it. Score never installs packages
        by itself.
      </p>
      {problem && <p role="alert">{settingProblem(problem, GONE).text}</p>}
    </>
  )
}

export function AddGoalCommand({
  agentId,
  runs,
  folder,
  onAdded,
  onClose,
  onBack,
}: {
  agentId: string
  runs: GoalCommandKind
  /** Only this one: that of the goal. */
  folder?: string
  onAdded?: (command: string) => void
  onClose: () => void
  onBack: () => void
}) {
  const { read, keep } = useGoalCommands(agentId)
  return (
    <AddCommand
      title={runs === 'check' ? 'Add a command for goals' : 'Add a command before a goal starts'}
      example={runs === 'check' ? undefined : 'npm run db:generate'}
      folders={folder === undefined ? (read.data?.folders ?? []) : [folder]}
      note={RUNS}
      add={async (command) => {
        keep(await addGoalCommand(agentId, { ...command, runs }))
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
  const [adding, setAdding] = useState<GoalCommandKind | null>(null)
  if (adding !== null)
    return (
      <AddGoalCommand
        {...{ agentId, folder, onClose }}
        runs={adding}
        {...(adding === 'check' && {
          onAdded: (command: string) => {
            onAdded(command)
            onClose()
          },
        })}
        onBack={() => setAdding(null)}
      />
    )
  return (
    <ReadWindow title="Commands Score may run" wide onClose={onClose}>
      <GoalCommandList agentId={agentId} onAdd={phone ? null : setAdding} />
      {phone && <p className="small muted">You can add commands on a computer.</p>}
    </ReadWindow>
  )
}
