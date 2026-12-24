import type { McpServer, McpTool } from '@score/contract'
import { useState, type FormEvent } from 'react'
import { PasswordField, SettingRefusal } from '../PasswordField.tsx'
import { useSecretForm } from '../use-secret-form.ts'
import { readingNote, readingTools } from './connector-model.ts'
import { newerServer, runTools, useKeepConnector } from './connector-queries.ts'

const keyOf = (tool: McpTool) => JSON.stringify([tool.name, tool.digest])

/**
 * One step for many reading tools (RT.U3-16): the person ticks them by name and gives the password once. Nothing is ticked for
 * them, as the server's word about a tool is only its word. A tick is for the tool as it is shown: one that changes loses it.
 */
export function ConnectorReading({ server }: { server: McpServer }) {
  const keep = useKeepConnector()
  const [open, setOpen] = useState(false)
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set())
  const form = useSecretForm('This connector is gone. It was removed somewhere else.')
  const offered = readingTools(server.tools)
  const said = offered.filter((tool) => tool.saysReadOnly)
  const chosen = offered.filter((tool) => ticked.has(keyOf(tool)))
  if (offered.length < 2 && !open) return null

  function close() {
    form.forget()
    form.setProblem(null)
    setTicked(new Set())
    setOpen(false)
  }
  if (!open)
    return (
      <p>
        <button type="button" className="btn sm" onClick={() => setOpen(true)}>
          Let several reading tools run
        </button>
      </p>
    )
  const tick = (tool: McpTool) =>
    setTicked((now) => {
      const next = new Set(now)
      if (!next.delete(keyOf(tool))) next.add(keyOf(tool))
      return next
    })
  return (
    <form
      className="bold-connector-run"
      aria-label="Let reading tools run without asking"
      autoComplete="off"
      onSubmit={(event: FormEvent) => {
        event.preventDefault()
        if (form.password === '' || form.busy || chosen.length === 0) return
        const tools = chosen.map(({ name, digest }) => ({ name, digest }))
        void form.send(
          () => runTools(server.id, { tools, password: form.password }),
          (now) => {
            keep(now)
            close()
          },
          (error) => {
            const now = newerServer(error)
            if (!now) return null
            keep(now)
            return {
              text: 'Some tools changed since you looked, so nothing was set. Read the list again.',
            }
          },
        )
      }}
    >
      <p>
        Tick the tools that only read. Every ticked agent may then use them with any input, and
        nobody is asked. A tool asks again when the server changes it.
      </p>
      {said.length > 1 && (
        <p>
          <button
            type="button"
            className="btn sm ghost"
            disabled={form.busy}
            onClick={() => setTicked((now) => new Set([...now, ...said.map(keyOf)]))}
          >
            Tick the {said.length} the server says only read
          </button>
        </p>
      )}
      <ul className="bold-connector-ticks bold-connector-reading">
        {offered.map((tool) => (
          <li key={keyOf(tool)}>
            <label className="check">
              <input
                type="checkbox"
                checked={ticked.has(keyOf(tool))}
                disabled={form.busy}
                onChange={() => tick(tool)}
              />
              <span>
                <code>{tool.name}</code>
                <span className="small muted">{readingNote(tool)}</span>
              </span>
            </label>
          </li>
        ))}
      </ul>
      <PasswordField {...form.field} />
      <div className="row wrap">
        <button
          type="submit"
          className="btn sm primary"
          disabled={form.password === '' || form.busy || chosen.length === 0}
        >
          {form.busy
            ? 'Saving…'
            : chosen.length === 0
              ? 'Let them run'
              : `Let ${chosen.length === 1 ? 'this one' : `these ${chosen.length}`} run`}
        </button>
        <button type="button" className="btn sm ghost" disabled={form.busy} onClick={close}>
          Cancel
        </button>
      </div>
      <SettingRefusal problem={form.problem} />
    </form>
  )
}
