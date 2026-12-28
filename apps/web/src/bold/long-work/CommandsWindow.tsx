import { useState } from 'react'
import { settingProblem } from '../setting-problem.ts'
import { AddCommand } from './AddCommand.tsx'
import { AddGoalCommand, GoalCommandList, type GoalCommandKind } from './GoalCommands.tsx'
import { GONE, usedWords } from './long-work-model.ts'
import { addLongCommand } from './long-work-queries.ts'
import { ReadWindow, type LongWindowProps } from './ReadWindow.tsx'

/** The commands an agent may run without asking: each exactly as written, in one folder. */
export function CommandsWindow(props: LongWindowProps) {
  const { agentId, name, now, acts, phone, onClose } = props
  const [adding, setAdding] = useState<'agent' | GoalCommandKind | null>(null)
  const back = { onClose, onBack: () => setAdding(null) }
  if (adding === 'agent')
    return (
      <AddCommand
        folders={now.folders}
        add={async (command) => acts.keep(await addLongCommand(agentId, command))}
        {...back}
      />
    )
  if (adding !== null) return <AddGoalCommand agentId={agentId} runs={adding} {...back} />
  return (
    <ReadWindow title="Commands without asking" wide onClose={onClose}>
      <p>{name} may run exactly these, each in one folder.</p>
      {now.listNote && <p className="bold-lw-warn">{now.listNote}</p>}
      {now.commands.length === 0 ? (
        <p className="muted">Nothing yet. It asks you each time.</p>
      ) : (
        <ul className="bold-lw-commands">
          {now.commands.map(({ id, command, folder, usedAt }) => (
            <li key={id}>
              <div>
                <code>{command}</code>
                <span className="small muted">
                  {folder} · {usedWords(usedAt)}
                </span>
              </div>
              <button
                type="button"
                className="btn sm"
                aria-label={`Remove ${command}`}
                disabled={acts.remove.isPending}
                onClick={() => acts.remove.mutate(id)}
              >
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}
      {acts.remove.isError && <p role="alert">{settingProblem(acts.remove.error, GONE).text}</p>}
      <p className="small muted">
        Never on this list, judged by what the command says: push, merge, tags and releases,
        deleting folders, anything with a secret.
      </p>
      {phone ? (
        <p className="small muted">You can add commands on a computer.</p>
      ) : (
        <div className="bold-lw-acts">
          <button type="button" className="btn primary" onClick={() => setAdding('agent')}>
            Add a command
          </button>
        </div>
      )}
      <GoalCommandList agentId={agentId} onAdd={phone ? null : setAdding} />
    </ReadWindow>
  )
}
