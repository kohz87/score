import type { McpServer } from '@score/contract'
import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { PasswordField, SettingRefusal } from '../PasswordField.tsx'
import { idFromName } from '../providers/providers-model.ts'
import { useSecretForm } from '../use-secret-form.ts'
import { changeConnector } from './connector-queries.ts'
import {
  fetchesCode,
  isAnotherProgram,
  NETWORKS,
  programChange,
  programDraftOf,
  programRequest,
  type ProgramDraft,
} from './program-model.ts'
import { addProgram, changeProgram } from './program-queries.ts'
import { ProgramFolders } from './ProgramFolders.tsx'
import { ProgramVariables } from './ProgramVariables.tsx'

/**
 * A connector that is a program on this computer: a new one, or changes to one. Values and password live in this
 * component's state alone and leave it after every answer.
 */
export function ProgramForm({
  server,
  onDone,
  onClose,
}: {
  /** Left out: a new one. */
  server?: McpServer
  onDone: (server: McpServer) => void
  onClose: () => void
}) {
  const [draft, setDraft] = useState(() => programDraftOf(server))
  /** The fields of the values are read, not driven: another round draws them empty. */
  const [round, setRound] = useState(0)
  const [valuesGone, setValuesGone] = useState(false)
  const form = useSecretForm('This connector is gone. It was removed somewhere else.')
  const { password, busy } = form
  const nameField = useRef<HTMLInputElement>(null)
  const id = useId()
  useEffect(() => nameField.current?.focus(), [])

  const change = (part: Partial<ProgramDraft>) => {
    setDraft((now) => ({ ...now, ...part }))
    if (part.env) setValuesGone(false)
    form.setProblem(null)
  }
  const label = draft.name.trim()
  const made = idFromName(label)
  const fetches = fetchesCode(draft.command)
  const another = !server?.program || isAnotherProgram(server.program, draft)
  // A made-up password: whether the form is complete doesn't depend on which one is typed.
  const complete = server
    ? label !== '' && (another ? programChange(draft, 'x') !== null : label !== server.label)
    : programRequest(draft, 'x') !== null
  const ready = complete && !busy && !valuesGone && (!another || password !== '')

  function submit(event: FormEvent) {
    event.preventDefault()
    if (!ready) return
    const typed = draft.env.some(({ value }) => value !== '')
    const forget = () => {
      setDraft((now) => ({ ...now, env: now.env.map((one) => ({ ...one, value: '' })) }))
      setRound((now) => now + 1)
    }
    void form.send(
      async () => {
        if (!server) return addProgram(programRequest(draft, password)!)
        // The program first: a refused one keeps the old name too.
        let now = another ? await changeProgram(server.id, programChange(draft, password)!) : server
        if (label !== server.label) now = await changeConnector(server.id, { label })
        return now
      },
      (stored) => {
        forget()
        onDone(stored)
      },
      () => {
        forget()
        setValuesGone(typed)
      },
    )
  }

  return (
    <form
      className="bold-connector-form"
      data-protected="flex"
      aria-label={server ? `Change ${server.label}` : 'Add a program'}
      autoComplete="off"
      onSubmit={submit}
    >
      {!server && (
        <p>
          The program runs locked away from your files, your network and Score. You approve it
          before its first start.
        </p>
      )}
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
        <span className="lab">Command</span>
        <input
          className="field mono"
          required
          maxLength={1024}
          autoCapitalize="off"
          spellCheck={false}
          placeholder="npx"
          value={draft.command}
          onChange={(event) => change({ command: event.target.value })}
        />
      </label>
      <label>
        <span className="lab">Arguments, one on each line</span>
        <textarea
          className="field mono"
          rows={3}
          autoCapitalize="off"
          spellCheck={false}
          placeholder={'notes-server@1.2.3\n--read-only'}
          value={draft.args}
          onChange={(event) => change({ args: event.target.value })}
        />
      </label>
      {fetches ? (
        <p className="small" role="note">
          {draft.command.trim()} fetches code from the internet. Name one fixed version, like{' '}
          <code>name@1.2.3</code>. Score fetches it once, in a step of its own in which nothing of
          it runs, and starts only what was fetched then.
        </p>
      ) : (
        <>
          <label>
            <span className="lab">Folder with the program, if it isn’t part of the system</span>
            <input
              className="field mono"
              maxLength={1024}
              autoCapitalize="off"
              spellCheck={false}
              aria-describedby={`${id}-copy`}
              placeholder="~/projects/my-server"
              value={draft.source}
              onChange={(event) => change({ source: event.target.value })}
            />
          </label>
          <p className="small muted" id={`${id}-copy`}>
            Score copies the folder now and runs the copy, so that no agent can change it later.
            Git’s folder and files that hold keys stay behind. A link that leads out of it isn’t
            taken.
          </p>
        </>
      )}
      <ProgramVariables key={round} env={draft.env} onChange={(env) => change({ env })} />
      {valuesGone && (
        <p className="small" role="note">
          Enter the values again: they aren’t kept after a refusal.
        </p>
      )}
      <fieldset className="bold-program-set">
        <legend className="lab">What it may reach</legend>
        {(['none', 'internet'] as const).map((network) => (
          <label key={network} className="check">
            <input
              type="radio"
              name={`${id}-network`}
              checked={draft.network === network}
              onChange={() => change({ network })}
            />
            {NETWORKS[network]}
          </label>
        ))}
      </fieldset>
      <ProgramFolders folders={draft.folders} onChange={(folders) => change({ folders })} />
      {server && another && (
        <p className="small" role="note">
          This makes it another program: you approve it again, every tool asks first again, and what
          you allowed for a job ends.
        </p>
      )}
      {another && <PasswordField {...form.field} />}
      <SettingRefusal problem={form.problem} />
      <div className="row wrap">
        <button type="submit" className="btn primary" disabled={!ready}>
          {busy ? 'Saving…' : server ? 'Save' : 'Add program'}
        </button>
        <button type="button" className="btn ghost" disabled={busy} onClick={onClose}>
          Cancel
        </button>
      </div>
    </form>
  )
}
