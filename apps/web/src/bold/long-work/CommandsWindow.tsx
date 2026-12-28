import { LONG_COMMAND_MAX } from '@score/contract'
import { useId, useState, type FormEvent } from 'react'
import { PasswordField, SettingRefusal } from '../PasswordField.tsx'
import { settingProblem } from '../setting-problem.ts'
import { Frame } from '../shared-browser/SharedBrowserDialog.tsx'
import { useSecretForm } from '../use-secret-form.ts'
import { GONE, HONEST, usedWords } from './long-work-model.ts'
import { addLongCommand } from './long-work-queries.ts'
import { ReadWindow, type LongWindowProps } from './ReadWindow.tsx'

/** The commands an agent may run without asking: each exactly as written, in one folder. */
export function CommandsWindow(props: LongWindowProps) {
  const { name, now, acts, phone, onClose } = props
  const [adding, setAdding] = useState(false)
  if (adding && !phone) return <AddCommand {...props} onBack={() => setAdding(false)} />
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
          <button type="button" className="btn primary" onClick={() => setAdding(true)}>
            Add a command
          </button>
        </div>
      )}
    </ReadWindow>
  )
}

function AddCommand({
  agentId,
  now,
  acts,
  onClose,
  onBack,
}: LongWindowProps & { onBack: () => void }) {
  const id = useId()
  const [command, setCommand] = useState('')
  const [folder, setFolder] = useState(now.folders[0]!)
  const form = useSecretForm(GONE)
  const ready = !form.busy && command.trim() !== '' && form.password !== ''
  function submit(event: FormEvent) {
    event.preventDefault()
    if (!ready) return
    const { password } = form
    void form.send(
      async () => acts.keep(await addLongCommand(agentId, { command, folder, password })),
      onBack,
    )
  }
  return (
    <Frame labelledBy={id} wide onClose={onClose}>
      <form className="bold-lw-window" autoComplete="off" onSubmit={submit}>
        <h2 id={id}>Add a command</h2>
        <div className="bold-lw-fields">
          <label>
            <span className="lab">Command</span>
            <input
              className="field bold-lw-mono"
              autoComplete="off"
              spellCheck={false}
              maxLength={LONG_COMMAND_MAX}
              placeholder="npm run check"
              value={command}
              onChange={(event) => setCommand(event.target.value)}
            />
          </label>
          <label>
            <span className="lab">Folder</span>
            <select
              className="field"
              value={folder}
              onChange={(event) => setFolder(event.target.value)}
            >
              {now.folders.map((path) => (
                <option key={path}>{path}</option>
              ))}
            </select>
          </label>
        </div>
        <PasswordField {...form.field} />
        <SettingRefusal problem={form.problem} />
        <p className="bold-lw-note">{HONEST}</p>
        <div className="bold-lw-acts">
          <button type="button" className="btn ghost" onClick={onBack}>
            Back
          </button>
          <button className="btn primary" disabled={!ready}>
            {form.busy ? 'Adding…' : 'Add'}
          </button>
        </div>
      </form>
    </Frame>
  )
}
