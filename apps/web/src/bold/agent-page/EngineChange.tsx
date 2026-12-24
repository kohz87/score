import { ModelChoiceSchema, type AgentDetail, type EngineChanged } from '@score/contract'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { Link } from 'react-router'
import { LoadProblem } from '../../components/LoadProblem.tsx'
import { PasswordField, SettingRefusal } from '../PasswordField.tsx'
import { useModelProviders } from '../providers/provider-queries.ts'
import { NEEDS_NEW_AGENT } from '../providers/personal-programs.ts'
import { focusSoon } from '../RemoveConfirm.tsx'
import { useSecretForm } from '../use-secret-form.ts'
import {
  ACCESS,
  blockerLink,
  BLOCKERS,
  ENGINE_NAME,
  FIELD_TEXT,
  OFFERED,
  RESET_TEXT,
  SCREEN_OFF_TEXT,
  sizeText,
} from './engine-change-model.ts'
import {
  engineChangedQuery,
  enginePreviewQuery,
  newBlockers,
  textChanged,
  putEngine,
  type ChangeableEngine,
} from './engine-change-queries.ts'
import { ModelPicker } from './ModelPicker.tsx'
import './engine-change.css'

const GONE = 'This agent can’t change its engine on this Score.'

/** The engine of an agent that can have another one: a select, and a dialog that says what the change does before it does it. */
export function EngineChange({ agent, from }: { agent: AgentDetail; from: ChangeableEngine }) {
  const [to, setTo] = useState<ChangeableEngine | null>(null)
  // The page of the other engine takes this one's place as soon as the change is known, and shows what came of it.
  const client = useQueryClient()
  const result = engineChangedQuery(agent.id)
  const changed = useQuery(result).data ?? null
  const setChanged = (answer: EngineChanged | null) => client.setQueryData(result.queryKey, answer)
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
        {OFFERED.map((engine) => (
          <option key={engine} value={engine}>
            {ENGINE_NAME[engine]}
          </option>
        ))}
      </select>
      <span className="small muted bold-row-note">{NEEDS_NEW_AGENT}</span>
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
  const form = useSecretForm(GONE)
  const { password, busy } = form
  const titleId = useId()
  useEffect(() => dialog.current?.showModal?.(), [])

  const choice = ModelChoiceSchema.safeParse({ ...model, model: model.model.trim() })
  const blockers = preview.data?.blockers ?? []
  const text = preview.data?.instructions ?? null
  const tooLong = text !== null && text.bytes > text.limit
  const free = preview.isSuccess && blockers.length === 0 && !tooLong
  const ready = free && !busy && (to === 'score' ? choice.success : password !== '')

  function submit(event: FormEvent) {
    event.preventDefault()
    if (!ready) return
    void form.send(
      () =>
        putEngine(agent.id, {
          engine: to,
          confirm: true,
          ...(to === 'score'
            ? { model: choice.data }
            : { password, instructionsDigest: text?.digest }),
        }),
      onChanged,
      (error) => {
        const now = newBlockers(error)
        if (now && preview.data)
          client.setQueryData(query.queryKey, { ...preview.data, blockers: now })
        // The dialog shows the text as it is now, before it can be confirmed again.
        if (textChanged(error)) void client.invalidateQueries({ queryKey: query.queryKey })
      },
    )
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
            {changed.screenOff && <li>{SCREEN_OFF_TEXT}</li>}
            {changed.taken.map(({ field: name, from }) => (
              <li key={name}>
                {FIELD_TEXT[name]}: what it had on {ENGINE_NAME[from]} counts now. The other one
                wasn’t kept.
              </li>
            ))}
          </ul>
          {changed.reset.length + changed.taken.length === 0 && !changed.screenOff && (
            <p>Nothing else had to change.</p>
          )}
          <div className="row wrap">
            <button type="button" className="btn primary" autoFocus onClick={close}>
              Done
            </button>
          </div>
        </>
      ) : (
        <form autoComplete="off" onSubmit={submit}>
          <h2 id={titleId}>{`Run ${agent.name} on ${ENGINE_NAME[to]}`}</h2>
          {preview.isPending && <p role="status">Checking what this would change…</p>}
          {preview.isError && (
            <LoadProblem error={preview.error} what="what this would change" gone={GONE} />
          )}
          {blockers.length > 0 && (
            <>
              <p>{ENGINE_NAME[to]} can’t take over yet. Change these first:</p>
              <ul aria-label="What blocks the change">
                {blockers.map((blocker) => {
                  const { kind, id, label } = blocker
                  const link = blockerLink(blocker, agent.id)
                  return (
                    <li key={`${kind} ${id}`}>
                      {id === 'more' ? '' : `${BLOCKERS[kind]}: `}
                      {link ? (
                        <Link className="link" to={link}>
                          {label}
                        </Link>
                      ) : (
                        label
                      )}
                    </li>
                  )
                })}
              </ul>
            </>
          )}
          {tooLong && blockers.length === 0 && (
            <p role="alert">
              Its personality and instructions are {sizeText(text)}. Shorten them on this page
              first.
            </p>
          )}
          {free && (
            <>
              <p>
                Its chats stay. Network, sandbox, connectors and everything you allowed go back to
                their strict start.
              </p>
              {preview.data.access && (
                <p>
                  On Codex it may <b>{ACCESS[preview.data.access]}</b>. You can change that on its
                  page.
                </p>
              )}
              <p>
                If its name, role, folder or text was changed on both engines, the newer side counts
                and <b>the other one isn’t kept</b>.
              </p>
              {text && (
                <div>
                  <p>
                    <b>Codex gets one text</b> <span className="muted">{sizeText(text)}</span>
                  </p>
                  <pre tabIndex={0} aria-label="The text Codex would get">
                    {text.text || '(empty)'}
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
                  <PasswordField {...form.field} />
                </>
              )}
            </>
          )}
          <SettingRefusal problem={form.problem} />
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
