import { useEffect, useRef, useState, type FormEvent } from 'react'
import { failure, TerminalCommand } from '../../routes/settings/TerminalCommand.tsx'
import {
  useConnections,
  useRecheckSettings,
  useSettingsActions,
} from '../../routes/settings/settings-queries.ts'
import { parseToolCommand } from '../tool-command.ts'

/** A tool server for Hermes agents: Hermes keeps it, so adding one gives the command to run there. */
export function HermesToolAdd({ onClose }: { onClose: () => void }) {
  const [command, setCommand] = useState<string | null>(null)
  const [draft, setDraft] = useState({ name: '', target: '' })
  const [formProblem, setFormProblem] = useState('')
  const nameField = useRef<HTMLInputElement>(null)
  useEffect(() => nameField.current?.focus(), [])
  // Watches for the new server while the command waits to be run.
  useConnections(command !== null)
  const recheck = useRecheckSettings()
  const { addToolServer } = useSettingsActions()

  function add(event: FormEvent) {
    event.preventDefault()
    const target = draft.target.trim()
    const parsed = /^https?:\/\//i.test(target) ? null : parseToolCommand(target)
    if (parsed && !parsed.ok) {
      setFormProblem(parsed.error)
      return
    }
    const request = parsed
      ? { name: draft.name.trim(), command: parsed.argv }
      : { name: draft.name.trim(), url: target }
    setFormProblem('')
    addToolServer.mutate(request, {
      onSuccess: (result) => {
        if (result.command) setCommand(result.command)
        setDraft({ name: '', target: '' })
      },
    })
  }

  return (
    <div className="card">
      <form
        className="bold-tool-add"
        data-protected="flex"
        aria-label="Add a tool server"
        noValidate
        onSubmit={add}
      >
        <label>
          <span className="lab">Name</span>
          <input
            ref={nameField}
            className="field"
            required
            aria-label="Name"
            pattern="[A-Za-z0-9][A-Za-z0-9_\-]{0,63}"
            placeholder="For example tickets"
            value={draft.name}
            onChange={(event) => setDraft({ ...draft, name: event.target.value })}
          />
        </label>
        <label>
          <span className="lab">Address or command</span>
          <input
            className="field"
            required
            aria-label="Address or command"
            aria-describedby="bold-tool-command-hint"
            placeholder="https://… or a command"
            value={draft.target}
            onChange={(event) => {
              setDraft({ ...draft, target: event.target.value })
              setFormProblem('')
            }}
          />
        </label>
        <button type="submit" className="btn primary" disabled={addToolServer.isPending}>
          {addToolServer.isPending ? 'Working…' : 'Add tool server'}
        </button>
        <button type="button" className="btn ghost" onClick={onClose}>
          {command ? 'Close' : 'Cancel'}
        </button>
      </form>
      {formProblem && <p role="alert">{formProblem}</p>}
      {addToolServer.isError && (
        <p role="alert">{failure(addToolServer.error, 'add this tool server')}</p>
      )}
      {command && (
        <TerminalCommand
          command={command}
          onClose={() => {
            setCommand(null)
            recheck()
          }}
        />
      )}
      <p className="small muted" id="bold-tool-command-hint">
        You get a command to run in Hermes. Don’t paste tokens or passwords into the command: Hermes
        keeps those in each agent’s own settings. Separate arguments with spaces and put quotes
        around one that contains spaces.
      </p>
    </div>
  )
}
