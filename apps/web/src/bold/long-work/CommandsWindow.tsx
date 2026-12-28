import { useState } from 'react'
import { Chevron } from '../goal/goal-parts.tsx'
import { settingProblem } from '../setting-problem.ts'
import { AddCommand } from './AddCommand.tsx'
import { CommandRows } from './CommandRows.tsx'
import { AddGoalCommand, GoalCommandList } from './GoalCommands.tsx'
import { GONE, usedWords } from './long-work-model.ts'
import { addLongCommand } from './long-work-queries.ts'
import { ReadWindow, type LongWindowProps } from './ReadWindow.tsx'

/** The commands an agent may run without asking: each exactly as written, in one folder. */
export function CommandsWindow(props: LongWindowProps) {
  const { agentId, name, now, acts, phone, onClose } = props
  const [adding, setAdding] = useState<'agent' | 'goal' | null>(null)
  const [goals, setGoals] = useState(false)
  const back = { onClose, onBack: () => setAdding(null) }
  if (adding === 'goal') return <AddGoalCommand agentId={agentId} {...back} />
  if (adding === 'agent')
    return (
      <AddCommand
        folders={now.folders}
        add={async (command) => acts.keep(await addLongCommand(agentId, command))}
        {...back}
      />
    )
  if (goals)
    return (
      <ReadWindow key="goals" title="Commands for goals" wide onClose={onClose}>
        <GoalCommandList
          agentId={agentId}
          onAdd={phone ? null : () => setAdding('goal')}
          onBack={() => setGoals(false)}
        />
        {phone && <p className="small muted">You can add commands on a computer.</p>}
      </ReadWindow>
    )
  return (
    <ReadWindow title="Commands without asking" wide onClose={onClose}>
      <p>{name} may run exactly these, each in one folder and in Score’s own copies of it.</p>
      {now.listNote && <p className="bold-lw-warn">{now.listNote}</p>}
      <CommandRows
        rows={now.commands.map(({ folder, usedAt, ...row }) => ({
          ...row,
          says: `${folder} · ${usedWords(usedAt)}`,
        }))}
        busy={acts.remove.isPending}
        remove={(id) => acts.remove.mutate(id)}
        empty="Nothing yet. It asks you each time."
      />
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
      <button type="button" className="bold-lw-row bold-lw-more" onClick={() => setGoals(true)}>
        <span>For goals</span>
        <Chevron />
      </button>
    </ReadWindow>
  )
}
