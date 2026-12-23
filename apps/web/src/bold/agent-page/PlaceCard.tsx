import type { AgentProfile, SandboxKind } from '@score/contract'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useState, type FormEvent, type ReactNode } from 'react'
import { LoadProblem } from '../../components/LoadProblem.tsx'
import { PathText } from '../../components/PathText.tsx'
import { PartRow } from '../parts/PartRow.tsx'
import { PasswordField, SettingRefusal } from '../PasswordField.tsx'
import { useSecretForm } from '../use-secret-form.ts'
import { useSharedWorkspaces } from '../workspaces-queries.ts'
import {
  FOLDER_WARNING,
  needsPassword,
  NETWORK_NOTE,
  placeChange,
  placeOf,
  RESETS,
  RUNS_IN,
  RUNS_IN_NOTE,
  type Place,
} from './place-model.ts'
import { makeFolder, patchPlace, sandboxStatusQuery } from './place-queries.ts'
import { profileQuery } from './profile-queries.ts'

const KINDS = ['docker', 'local'] as const satisfies readonly SandboxKind[]
const NO_FOLDER = ''
const OTHER = 'other'
/** A folder's own name; the whole path stands under the field. */
const lastPart = (path: string) => path.split('/').findLast((part) => part !== '') ?? path

/**
 * Where a Score agent's commands run, whether they reach the network, and its folder. One form with one Save; what a change
 * resets is said before it, and what lets commands reach more asks for the security password.
 */
export function PlaceCard({ profile }: { profile: AgentProfile }) {
  const client = useQueryClient()
  const status = useQuery(sandboxStatusQuery)
  const shared = useSharedWorkspaces()
  const stored = placeOf(profile)
  const [draft, setDraft] = useState<Partial<Place>>({})
  const [typing, setTyping] = useState(false)
  const form = useSecretForm('This agent is gone. It was removed somewhere else.')
  const { password, busy } = form
  const [notice, setNotice] = useState('')

  const place = { ...stored, ...draft }
  const change = placeChange(stored, {
    ...place,
    workspace: place.workspace?.trim() || null,
  })
  const canMake = stored.workspace === null && change === null
  const secret = needsPassword(stored, change) || (canMake && !typing && stored.sandbox === 'local')
  const folders = shared.data ?? []
  const listed = place.workspace === null || folders.some(({ path }) => path === place.workspace)
  const own = typing || (!listed && place.workspace !== stored.workspace)

  /** "Another folder" with nothing typed says nothing yet; it must not take the folder away. */
  const unsaid = own && !place.workspace?.trim()
  const ready = change !== null && !unsaid && !busy && (!secret || password !== '')

  const edit = (next: Partial<Place>) => {
    setDraft((now) => ({ ...now, ...next }))
    form.setProblem(null)
    setNotice('')
  }
  function run(work: () => Promise<AgentProfile>, said: string) {
    setNotice('')
    return form.send(work, (stored) => {
      client.setQueryData(profileQuery(profile.id).queryKey, stored)
      void client.invalidateQueries({ queryKey: ['team', 'detail', profile.id] })
      setDraft({})
      setTyping(false)
      setNotice(said)
    })
  }
  function submit(event: FormEvent) {
    event.preventDefault()
    if (!change || !ready) return
    void run(
      () => patchPlace(profile.id, { ...change, ...(secret ? { password } : {}) }),
      'Saved. It counts from the next command.',
    )
  }

  return (
    <form
      className="bold-place-form"
      data-protected="flex"
      aria-label="Where its commands run"
      autoComplete="off"
      onSubmit={submit}
    >
      <div className="bold-rows" data-wide data-then>
        <Row label="Runs in">
          <div role="radiogroup" aria-label="Runs in" className="bold-place-choices">
            {KINDS.map((kind) => {
              const here = status.data?.[kind]
              const chosen = place.sandbox === kind
              return (
                <label key={kind} className="bold-place-choice" data-on={chosen || undefined}>
                  <input
                    type="radio"
                    name="place-kind"
                    checked={chosen}
                    // What it has stays choosable, so a change can be taken back while it isn't ready.
                    disabled={busy || (!here?.ready && stored.sandbox !== kind)}
                    onChange={() => edit({ sandbox: kind })}
                  />
                  <span>
                    <b>{RUNS_IN[kind]}</b>
                    <span className="small muted">{RUNS_IN_NOTE[kind]}</span>
                    {here && !here.ready && (
                      <span className="small" data-key-tone="warn">
                        Not ready: {here.reason ?? 'Score can’t say why.'}
                      </span>
                    )}
                    {kind === 'local' && status.data?.local.ready && status.data.local.note && (
                      <span className="small" data-key-tone="warn">
                        {status.data.local.note}
                      </span>
                    )}
                  </span>
                </label>
              )
            })}
          </div>
          {status.isPending && <p role="status">Checking what is ready…</p>}
          {status.isError && (
            <p role="alert">
              Couldn’t check what is ready here.{' '}
              <button type="button" className="link" onClick={() => void status.refetch()}>
                Try again
              </button>
            </p>
          )}
        </Row>

        <Row label="Network">
          <label className="check">
            <input
              type="checkbox"
              checked={place.network}
              disabled={busy}
              onChange={(event) => edit({ network: event.target.checked })}
            />
            Commands may use the network
          </label>
          <p className="small muted">{place.network ? NETWORK_NOTE.on : NETWORK_NOTE.off}</p>
        </Row>

        <Row label="Folder">
          <select
            className="field"
            aria-label="Folder"
            disabled={busy}
            value={own ? OTHER : (place.workspace ?? NO_FOLDER)}
            onChange={({ target }) => {
              setTyping(target.value === OTHER)
              edit({
                workspace:
                  target.value === OTHER || target.value === NO_FOLDER ? null : target.value,
              })
            }}
          >
            <option value={NO_FOLDER}>No folder: no commands and no files</option>
            {stored.workspace !== null &&
              !folders.some(({ path }) => path === stored.workspace) && (
                <option value={stored.workspace}>{lastPart(stored.workspace)}</option>
              )}
            {folders.map(({ id, name, path }) => (
              <option key={id} value={path}>
                {name}
              </option>
            ))}
            <option value={OTHER}>Another folder…</option>
          </select>
          {own && (
            <input
              className="field mono"
              aria-label="Path of the folder"
              placeholder="/home/you/project"
              maxLength={4096}
              autoComplete="off"
              spellCheck={false}
              autoFocus
              disabled={busy}
              value={place.workspace ?? ''}
              onChange={(event) => edit({ workspace: event.target.value })}
            />
          )}
          {!own && place.workspace !== null && (
            <span className="mono small">
              <PathText path={place.workspace} />
            </span>
          )}
          {shared.isError && (
            <LoadProblem
              className="small muted"
              error={shared.error}
              what="the list of workspaces"
            />
          )}
          {place.workspace !== null && (
            <p className="bold-note bold-place-warning" data-protected="block" role="note">
              {FOLDER_WARNING}
            </p>
          )}
          {stored.workspace === null && (
            <button
              type="button"
              className="btn sm"
              disabled={busy || !canMake || (secret && password === '')}
              onClick={() =>
                void run(
                  () => makeFolder(profile.id, secret ? password : undefined),
                  'Made a folder for it.',
                )
              }
            >
              Make a folder
            </button>
          )}
        </Row>
      </div>

      {secret && <PasswordField {...form.field} />}
      <SettingRefusal problem={form.problem} />
      {change && !unsaid && <p className="bold-place-resets">{RESETS}</p>}
      {(change || own) && (
        <div className="row wrap">
          <button type="submit" className="btn primary" disabled={!ready}>
            {busy ? 'Saving…' : 'Save'}
          </button>
          <button
            type="button"
            className="btn ghost"
            disabled={busy}
            onClick={() => {
              form.forget()
              setDraft({})
              setTyping(false)
              form.setProblem(null)
            }}
          >
            Cancel
          </button>
        </div>
      )}
      {notice && <p role="status">{notice}</p>}
    </form>
  )
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <PartRow label={label}>
      <div className="bold-row-stack">{children}</div>
    </PartRow>
  )
}
