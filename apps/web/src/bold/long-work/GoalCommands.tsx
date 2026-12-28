import type { GoalCommands } from '@score/contract'
import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { workAppsQuery } from '../coding-screen/app-queries.ts'
import { settingProblem } from '../setting-problem.ts'
import { AddCommand } from './AddCommand.tsx'
import { addGoalCommand, useGoalCommands } from './goal-commands-queries.ts'
import { GONE } from './long-work-model.ts'
import { ReadWindow } from './ReadWindow.tsx'
import './long-work.css'

const RUNS =
  'Score runs such a command itself, with nobody asked. The agents can change the code it runs, so this also allows what they write.'

type Runs = GoalCommands['commands'][number]['runs']
/** `app` has those that run only with a new database too. */
export type GoalCommandKind = Exclude<Runs, 'new'>
const kindOf = (runs: Runs): GoalCommandKind => (runs === 'new' ? 'app' : runs)
interface Kind {
  runs: GoalCommandKind
  title: string
  says: string
  add: string
  /** The end of the name of Remove. */
  suffix: string
  adding: { title: string; example?: string }
}
const KINDS: readonly Kind[] = [
  {
    runs: 'check',
    title: 'For “Done when” of goals',
    says: 'Score runs these itself after each round of a goal, where “Done when” names them.',
    add: 'Add one for goals',
    suffix: 'for goals',
    adding: { title: 'Add a command for goals' },
  },
  {
    runs: 'start',
    title: 'Before a goal starts',
    says: 'Score runs these itself in the goal’s copy, in this order: at the start, and after a round that changed the lock file. Such as what makes files that Git ignores. Each has 15 minutes; after one that takes longer, none runs again for that goal unless you change the list.',
    add: 'Add one before the start',
    suffix: 'before the start',
    adding: { title: 'Add a command before a goal starts', example: 'npm run db:generate' },
  },
  {
    runs: 'app',
    title: 'Before the app starts',
    says: 'Score runs these itself beside the app that agents look at, in this order, each time it starts. They reach the app’s own database and no network. Each has 10 minutes.',
    add: 'Add one before the app',
    suffix: 'before the app',
    adding: { title: 'Add a command before the app starts', example: 'npm run db:migrate' },
  },
]

/** Whether the project in a folder is known to have no database beside its app, so that nothing "only with a new database" ever runs. */
function useNoDatabase(agentId: string, matters: boolean): (folder: string) => boolean {
  const { data } = useQuery({ ...workAppsQuery(agentId), enabled: matters })
  return (folder) =>
    data !== undefined &&
    !data.folders.some((one) => one.folder === folder && one.app?.database != null)
}

/** The commands for goals, for each folder this agent works in. `onAdd` null: only on a computer. */
export function GoalCommandList({
  agentId,
  only,
  onAdd,
}: {
  agentId: string
  /** Only this part of it. */
  only?: GoalCommandKind
  onAdd: ((runs: GoalCommandKind) => void) | null
}) {
  const { read, remove } = useGoalCommands(agentId)
  const problem = remove.error ?? (read.data ? null : read.error)
  const isNever = useNoDatabase(agentId, read.data?.commands.some(({ runs }) => runs === 'new') ?? false) // prettier-ignore
  return (
    <>
      {KINDS.filter(({ runs }) => only === undefined || runs === only).map((kind) => {
        const { runs, title, says, add, suffix } = kind
        const list = read.data?.commands.filter((one) => kindOf(one.runs) === runs)
        return (
          <section key={runs} className="bold-lw-goals" aria-label={title}>
            {only === undefined && <h3>{title}</h3>}
            <p className="small muted">{says}</p>
            {list && list.length > 0 && (
              <ul className="bold-lw-commands">
                {list.map(({ id, command, folder, runs: when }) => (
                  <li key={id}>
                    <div>
                      <code>{command}</code>
                      <span className="small muted">
                        {folder}
                        {when === 'new' && ' · only with a new database'}
                      </span>
                      {when === 'new' && isNever(folder) && (
                        <span className="small">
                          Doesn’t run: this app has no database. Add one under “The app”.
                        </span>
                      )}
                    </div>
                    <button
                      type="button"
                      className="btn sm"
                      aria-label={`Remove ${command} ${suffix}`}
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
        {only === undefined ? 'These lists belong' : 'The list belongs'} to the project, whichever
        agent works on it. Score never installs packages by itself.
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
  const [onlyNew, setOnlyNew] = useState(false)
  const { adding } = KINDS.find((kind) => kind.runs === runs)!
  const folders = folder === undefined ? (read.data?.folders ?? []) : [folder]
  const isNever = useNoDatabase(agentId, runs === 'app')
  const without = folders.filter(isNever)
  return (
    <AddCommand
      {...adding}
      more={
        runs === 'app' && (
          <>
            <label className="check">
              <input
                type="checkbox"
                checked={onlyNew}
                onChange={(event) => setOnlyNew(event.target.checked)}
              />
              <span>Only with a new database, such as what fills it</span>
            </label>
            {onlyNew && without.length > 0 && (
              <p className="small" role="status">
                It won’t run yet:{' '}
                {folders.length === 1 ? 'this app' : `the app in ${without.join(', ')}`} has no
                database. Add one under “The app”.
              </p>
            )}
          </>
        )
      }
      folders={folders}
      note={RUNS}
      add={async (command) => {
        keep(
          await addGoalCommand(agentId, {
            ...command,
            runs: runs === 'app' && onlyNew ? 'new' : runs,
          }),
        )
        onAdded?.(command.command)
      }}
      {...{ onClose, onBack }}
    />
  )
}

/** From the Screen card: only what runs before the app. */
export function AppCommandsWindow({ agentId, onClose }: { agentId: string; onClose: () => void }) {
  const [adding, setAdding] = useState(false)
  if (adding)
    return <AddGoalCommand {...{ agentId, onClose }} runs="app" onBack={() => setAdding(false)} />
  return (
    <ReadWindow title="Before the app starts" wide onClose={onClose}>
      <GoalCommandList agentId={agentId} only="app" onAdd={() => setAdding(true)} />
    </ReadWindow>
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
