import { ModelChoiceSchema, type AgentDetail, type EngineChanged } from '@score/contract'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { Link } from 'react-router'
import { PasswordField, SettingRefusal } from '../PasswordField.tsx'
import { useModelProviders } from '../providers/provider-queries.ts'
import { focusSoon } from '../RemoveConfirm.tsx'
import { settingProblem, type SettingProblem } from '../setting-problem.ts'
import { BLOCKERS, ENGINE_NAME, FIELD_TEXT, RESET_TEXT, sizeText } from './engine-change-model.ts'
import {
  enginePreviewQuery,
  newBlockers,
  putEngine,
  type ChangeableEngine,
} from './engine-change-queries.ts'
import { ModelPicker } from './ModelPicker.tsx'
import './engine-change.css'

const GONE = 'This agent can’t change its engine on this Score.'

/** The engine of an agent that can have another one: a select, and a dialog that says what the change does before it does it. */
export function EngineChange({ agent, from }: { agent: AgentDetail; from: ChangeableEngine }) {
  const [to, setTo] = useState<ChangeableEngine | null>(null)
  const [changed, setChanged] = useState<EngineChanged | null>(null)
  const id = useId()
  return (
    <>
      <select
        id={id}
        className="field bold-engine-select"
        aria-label="Engine"
        value={from}
        onChange={(event) => {
          const next = event.target.value as ChangeableEngine
          if (next !== from) setTo(next)
        }}
      >
        {(Object.keys(ENGINE_NAME) as ChangeableEngine[]).map((engine) => (
          <option key={engine} value={engine}>
            {ENGINE_NAME[engine]}
          </option>
        ))}
      </select>
      {(to || changed) && (
        <EngineDialog
          agent={agent}
          to={to ?? changed!.engine}
          changed={changed}
          onChanged={setChanged}
          onClose={() => {
            setTo(null)
            setChanged(null)
            focusSoon(id)
          }}
        />
      )}
    </>
  )
}

function EngineDialog({
  agent,
  to,
  changed,
  onChanged,
  onClose,
}: {
  agent: AgentDetail
  to: ChangeableEngine
  changed: EngineChanged | null
  onChanged: (answer: EngineChanged) => void
  onClose: () => void
}) {
  const client = useQueryClient()
  const dialog = useRef<HTMLDialogElement>(null)
  const query = enginePreviewQuery(agent.id, to)
  const preview = useQuery({ ...query, enabled: changed === null })
  const providers = useModelProviders(to === 'score')
  const [model, setModel] = useState({ providerId: '', model: '' })
  const [password, setPassword] = useState('')
  const field = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<SettingProblem | null>(null)
  const titleId = useId()
  useEffect(() => dialog.current?.showModal?.(), [])

  const choice = ModelChoiceSchema.safeParse({ ...model, model: model.model.trim() })
  const blockers = preview.data?.blockers ?? []
  const free = preview.isSuccess && blockers.length === 0
  const ready = free && !busy && (to === 'score' ? choice.success : password !== '')

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!ready) return
    setBusy(true)
    setProblem(null)
    try {
      const answer = await putEngine(agent.id, {
        engine: to,
        confirm: true,
        ...(to === 'score' ? { model: choice.data } : { password }),
      })
      onChanged(answer)
    } catch (error) {
      const now = newBlockers(error)
      if (now && preview.data)
        client.setQueryData(query.queryKey, { ...preview.data, blockers: now })
      setProblem(settingProblem(error, GONE))
    } finally {
      setPassword('')
      if (field.current) field.current.value = ''
      setBusy(false)
    }
  }
  function close() {
    // Only now: the page of the new engine replaces the one this dialog stands on.
    if (changed)
      for (const queryKey of [['team'], ['chat', 'agents'], ['coding'], ['mcp-servers']])
        void client.invalidateQueries({ queryKey })
    onClose()
  }

  return (
    <dialog
      ref={dialog}
      className="bold-engine-change"
      data-protected="block"
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault()
        if (!busy) close()
      }}
    >
      {changed ? (
        <>
          <h2 id={titleId}>{`${agent.name} runs on ${ENGINE_NAME[changed.engine]} now`}</h2>
          <ul>
            {changed.reset.map((what) => (
              <li key={what}>{RESET_TEXT[what]}</li>
            ))}
            {changed.taken.map(({ field: name, from }) => (
              <li key={name}>
                {FIELD_TEXT[name]}: what it had on {ENGINE_NAME[from]} counts now. The other one
                wasn’t kept.
              </li>
            ))}
          </ul>
          {changed.reset.length + changed.taken.length === 0 && <p>Nothing else had to change.</p>}
          <div className="row wrap">
            <button type="button" className="btn primary" autoFocus onClick={close}>
              Done
            </button>
          </div>
        </>
      ) : (
        <form autoComplete="off" onSubmit={(event) => void submit(event)}>
          <h2 id={titleId}>{`Run ${agent.name} on ${ENGINE_NAME[to]}`}</h2>
          {preview.isPending && <p role="status">Checking what this would change…</p>}
          {preview.isError && <p role="alert">{settingProblem(preview.error, GONE).text}</p>}
          {blockers.length > 0 && (
            <>
              <p>{ENGINE_NAME[to]} can’t take over yet. Change these first:</p>
              <ul aria-label="What blocks the change">
                {blockers.map(({ kind, id, label }) => (
                  <li key={`${kind} ${id}`}>
                    {BLOCKERS[kind].what}:{' '}
                    <Link className="link" to={BLOCKERS[kind].link(id)}>
                      {label}
                    </Link>
                  </li>
                ))}
              </ul>
            </>
          )}
          {free && (
            <>
              <p>
                Its chats stay. Network, sandbox, connectors, access and everything you allowed go
                back to their strict start.
              </p>
              <p>
                If its name, role, folder or text was changed on both engines, the newer side counts
                and <b>the other one isn’t kept</b>.
              </p>
              {preview.data.instructions && (
                <div>
                  <p>
                    <b>Codex gets one text</b>{' '}
                    <span className="muted">{sizeText(preview.data.instructions)}</span>
                  </p>
                  <pre tabIndex={0} aria-label="The text Codex would get">
                    {preview.data.instructions.text || '(empty)'}
                  </pre>
                </div>
              )}
              {to === 'score' ? (
                <ModelPicker providers={providers.data ?? []} value={model} onChange={setModel} />
              ) : (
                <>
                  <p role="note">
                    Codex runs commands as your own account on this computer, so this needs your
                    password.
                  </p>
                  <PasswordField field={field} onChange={setPassword} />
                </>
              )}
            </>
          )}
          <SettingRefusal problem={problem} />
          <div className="row wrap">
            {free && (
              <button type="submit" className="btn primary" disabled={!ready}>
                {busy ? 'Changing…' : 'Change the engine'}
              </button>
            )}
            <button type="button" className="btn ghost" disabled={busy} onClick={close}>
              Cancel
            </button>
          </div>
        </form>
      )}
    </dialog>
  )
}
