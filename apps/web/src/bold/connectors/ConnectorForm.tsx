import type { McpServer } from '@score/contract'
import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { PasswordField, SettingRefusal } from '../PasswordField.tsx'
import { idFromName } from '../providers/providers-model.ts'
import { settingProblem, type SettingProblem } from '../setting-problem.ts'
import {
  changeNeedsPassword,
  changeRequest,
  connectorChange,
  createNeedsPassword,
  createRequest,
  draftOf,
  losesToken,
  type ConnectorDraft,
} from './connector-model.ts'
import { addConnector, changeConnector } from './connector-queries.ts'

/**
 * A connector by its address: a new one, or changes to one. Token and password live in this component's state alone and
 * leave it after every answer.
 */
export function ConnectorForm({
  server,
  onDone,
  onClose,
}: {
  /** Left out: a new one. */
  server?: McpServer
  onDone: (server: McpServer) => void
  onClose: () => void
}) {
  const [draft, setDraft] = useState(() => draftOf(server))
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<SettingProblem | null>(null)
  const nameField = useRef<HTMLInputElement>(null)
  const tokenField = useRef<HTMLInputElement>(null)
  const passwordField = useRef<HTMLInputElement>(null)
  const id = useId()
  useEffect(() => nameField.current?.focus(), [])

  const change = (part: Partial<ConnectorDraft>) => {
    setDraft((now) => ({ ...now, ...part }))
    setProblem(null)
  }
  const changes = server ? connectorChange(server, draft) : null
  const secret = changes ? changeNeedsPassword(changes) : createNeedsPassword(draft)
  const made = idFromName(draft.name.trim())
  const moved = server !== undefined && losesToken(server, draft)

  /** The fields are read, not driven: React would copy a driven field's text into the page's markup. */
  function forget() {
    setPassword('')
    setDraft((now) => ({ ...now, token: '' }))
    for (const field of [tokenField, passwordField]) if (field.current) field.current.value = ''
  }
  // A made-up password: whether the form is complete doesn't depend on which one is typed.
  const complete = changes ? changeRequest(changes, 'x') : createRequest(draft, 'x')
  const ready = complete !== null && !busy && (!secret || password !== '')

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!ready) return
    setBusy(true)
    setProblem(null)
    try {
      const body = changes ? changeRequest(changes, password) : null
      const stored = server
        ? await changeConnector(server.id, body!)
        : await addConnector(createRequest(draft, password)!)
      forget()
      onDone(stored)
    } catch (error) {
      forget()
      setProblem(settingProblem(error, 'This connector is gone. It was removed somewhere else.'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <form
      className="bold-connector-form"
      data-protected="flex"
      aria-label={server ? `Change ${server.label}` : 'Add a connector'}
      autoComplete="off"
      onSubmit={(event) => void submit(event)}
    >
      <label>
        <span className="lab">Name</span>
        <input
          ref={nameField}
          className="field"
          required
          maxLength={80}
          aria-describedby={server ? undefined : `${id}-made`}
          value={draft.name}
          onChange={(event) => change({ name: event.target.value })}
        />
      </label>
      {!server && (
        <p className="small muted" id={`${id}-made`}>
          {made ? (
            <>
              ID: <code>{made}</code>. It stays when you change the name.
            </>
          ) : (
            'Its ID is made from the name: letters from a to z and digits.'
          )}
        </p>
      )}
      <label>
        <span className="lab">Address</span>
        <input
          className="field mono"
          type="url"
          required
          maxLength={500}
          autoComplete="off"
          spellCheck={false}
          placeholder="https://mcp.example.com/mcp"
          value={draft.url}
          onChange={(event) => change({ url: event.target.value })}
        />
      </label>
      <label className="check">
        <input
          type="checkbox"
          checked={draft.local}
          onChange={(event) => change({ local: event.target.checked })}
        />
        It is on my own network
      </label>
      {draft.local && (
        <p className="small" role="note">
          Score may then reach this address inside your computer and network. Without https, the
          token and everything sent cross the network unprotected.
        </p>
      )}
      <label>
        <span className="lab">
          {server?.hasSecret && !moved
            ? 'New token (empty: keep the stored one)'
            : 'Token, if it needs one'}
        </span>
        <input
          ref={tokenField}
          className="field"
          type="password"
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
          maxLength={4096}
          onChange={(event) => change({ token: event.target.value })}
        />
      </label>
      {draft.token !== '' && draft.token.length < 8 && (
        <p className="small muted">A token has at least 8 characters.</p>
      )}
      {moved && server.hasSecret && (
        <p className="small" role="note">
          This is another server: the stored token is deleted, and every tool asks first again.
        </p>
      )}
      {secret && <PasswordField field={passwordField} onChange={setPassword} />}
      <SettingRefusal problem={problem} />
      <p className="small muted">
        A token is stored encrypted on the Score server and never shown again.
      </p>
      <div className="row wrap">
        <button type="submit" className="btn primary" disabled={!ready}>
          {busy ? 'Saving…' : server ? 'Save' : 'Add connector'}
        </button>
        <button type="button" className="btn ghost" disabled={busy} onClick={onClose}>
          Cancel
        </button>
      </div>
    </form>
  )
}
