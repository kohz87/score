import { LONG_COMMAND_MAX, type LongCommandAdd } from '@score/contract'
import { useId, useState, type FormEvent, type ReactNode } from 'react'
import { PasswordField, SettingRefusal } from '../PasswordField.tsx'
import { Frame } from '../shared-browser/SharedBrowserDialog.tsx'
import { useSecretForm } from '../use-secret-form.ts'
import { GONE, HONEST } from './long-work-model.ts'

/** One more command for one of the lists: the exact text, a folder, and the password. */
export function AddCommand({
  title = 'Add a command',
  folders,
  note = HONEST,
  example = 'npm run check',
  more,
  add,
  onClose,
  onBack,
}: {
  title?: string
  folders: readonly string[]
  note?: string
  example?: string | undefined
  /** What else can be chosen for it. */
  more?: ReactNode
  add: (command: LongCommandAdd) => Promise<unknown>
  onClose: () => void
  onBack: () => void
}) {
  const id = useId()
  const [command, setCommand] = useState('')
  const [folder, setFolder] = useState(folders[0]!)
  const form = useSecretForm(GONE)
  const ready = !form.busy && command.trim() !== '' && form.password !== ''
  function submit(event: FormEvent) {
    event.preventDefault()
    if (!ready) return
    const { password } = form
    void form.send(() => add({ command, folder, password }), onBack)
  }
  return (
    <Frame labelledBy={id} wide onClose={onClose}>
      <form className="bold-lw-window" autoComplete="off" onSubmit={submit}>
        <h2 id={id}>{title}</h2>
        <div className="bold-lw-fields">
          <label>
            <span className="lab">Command</span>
            <input
              className="field bold-lw-mono"
              autoComplete="off"
              spellCheck={false}
              maxLength={LONG_COMMAND_MAX}
              placeholder={example}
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
              {folders.map((path) => (
                <option key={path}>{path}</option>
              ))}
            </select>
          </label>
        </div>
        {more}
        <PasswordField {...form.field} />
        <SettingRefusal problem={form.problem} />
        <p className="bold-lw-note">{note} The list says so when Score doesn’t know a program.</p>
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
