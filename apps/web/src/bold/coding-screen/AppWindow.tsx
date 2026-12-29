import { WORK_APP_COMMAND_MAX, WORK_APP_VALUES_MAX, type WorkApps } from '@score/contract'
import { useQueryClient } from '@tanstack/react-query'
import { useId, useState, type FormEvent } from 'react'
import { GONE } from '../long-work/long-work-model.ts'
import { PasswordField, SettingRefusal } from '../PasswordField.tsx'
import { Frame } from '../shared-browser/SharedBrowserDialog.tsx'
import { useSecretForm } from '../use-secret-form.ts'
import { formOf, nextKey, putOf, type AppForm, type AppValue } from './app-model.ts'
import { AppDatabase } from './AppDatabase.tsx'
import { dropApp, putApp, workAppsQuery } from './app-queries.ts'

/** How Score starts the app of a project, said by a person once, with the security password (decision 250). */
export function AppWindow({
  agentId,
  name,
  now,
  onClose,
}: {
  agentId: string
  name: string
  now: WorkApps
  onClose: () => void
}) {
  const id = useId()
  const client = useQueryClient()
  const appIn = (path: string) => now.folders.find((one) => one.folder === path)?.app ?? null
  const [folder, setFolder] = useState(now.folders[0]!.folder)
  /** What was typed for each folder. */
  const [typed, setTyped] = useState<Readonly<Record<string, AppForm>>>({})
  const formIn = (path: string) => typed[path] ?? formOf(appIn(path))
  const form = formIn(folder)
  const setForm = (next: AppForm) => setTyped({ ...typed, [folder]: next })
  /** What was typed comes along into a folder of which nothing is known, unless it is what is known of this one. */
  const change = (path: string) => {
    if (!typed[path] && !appIn(path) && !appIn(folder)) setTyped({ ...typed, [path]: form })
    setFolder(path)
  }
  const secret = useSecretForm(GONE)
  const body = putOf(form, folder, secret.password)
  const keep = (next: WorkApps) => {
    client.setQueryData(workAppsQuery(agentId).queryKey, next)
    onClose()
  }
  function submit(event: FormEvent) {
    event.preventDefault()
    if (body && !secret.busy) void secret.send(() => putApp(agentId, body), keep)
  }
  const set = (key: number, next: Partial<AppValue>) =>
    setForm({
      ...form,
      values: form.values.map((one) => (one.key === key ? { ...one, ...next } : one)),
    })
  return (
    <Frame labelledBy={id} wide onClose={onClose}>
      <form className="bold-lw-window" autoComplete="off" onSubmit={submit}>
        <h2 id={id}>How does the app start?</h2>
        <p>
          Score starts it from the work’s own copy, in a closed place without a network. Only the
          agents’ browsers reach it there. This counts for every agent that works in this folder.
        </p>
        <div className="bold-lw-fields">
          <label>
            <span className="lab">Command</span>
            <input
              className="field bold-lw-mono"
              autoComplete="off"
              spellCheck={false}
              maxLength={WORK_APP_COMMAND_MAX}
              placeholder="npm run dev"
              value={form.command}
              onChange={(event) => setForm({ ...form, command: event.target.value })}
            />
          </label>
          <label>
            <span className="lab">Its address</span>
            <input
              className="field bold-lw-mono"
              autoComplete="off"
              spellCheck={false}
              maxLength={200}
              value={form.address}
              onChange={(event) => setForm({ ...form, address: event.target.value })}
            />
          </label>
          {now.folders.length > 1 && (
            <label className="bold-cs-wide">
              <span className="lab">Folder</span>
              <select
                className="field"
                value={folder}
                onChange={(event) => change(event.target.value)}
              >
                {now.folders.map(({ folder: path }) => (
                  <option key={path}>{path}</option>
                ))}
              </select>
            </label>
          )}
        </div>
        <h3>Values it needs</h3>
        <p className="small">
          Use test values only: {name} and every agent that writes the app can read them.
        </p>
        {form.values.length > 0 && (
          <ul className="bold-cs-values">
            {form.values.map(({ key, name: called, value }) => (
              <li key={key}>
                <input
                  className="field bold-lw-mono"
                  aria-label="Name"
                  autoComplete="off"
                  spellCheck={false}
                  maxLength={64}
                  placeholder="DATABASE_FILE"
                  readOnly={value === null}
                  value={called}
                  onChange={(event) => set(key, { name: event.target.value })}
                />
                {value === null ? (
                  <button type="button" className="btn sm" onClick={() => set(key, { value: '' })}>
                    Change its value
                  </button>
                ) : (
                  <input
                    className="field bold-lw-mono"
                    aria-label={`Value${called ? ` of ${called}` : ''}`}
                    autoComplete="off"
                    spellCheck={false}
                    maxLength={4000}
                    value={value}
                    onChange={(event) => set(key, { value: event.target.value })}
                  />
                )}
                <button
                  type="button"
                  className="btn ghost sm"
                  aria-label={`Remove ${called || 'this value'}`}
                  onClick={() =>
                    setForm({ ...form, values: form.values.filter((one) => one.key !== key) })
                  }
                >
                  Remove
                </button>
              </li>
            ))}
          </ul>
        )}
        {form.values.length < WORK_APP_VALUES_MAX && (
          <div>
            <button
              type="button"
              className="btn sm"
              onClick={() =>
                setForm({
                  ...form,
                  values: [...form.values, { key: nextKey(form.values), name: '', value: '' }],
                })
              }
            >
              Add a value
            </button>
          </div>
        )}
        <AppDatabase
          form={form}
          needsPostgres={now.needsPostgres}
          onChange={(next) => setForm({ ...form, ...next })}
        />
        <p className="small">
          Commands that have to run first, such as <code>npm run build</code>, stand under “Before
          it starts” on the card.
        </p>
        <p className="bold-lw-note">
          There is no network, so nothing can be downloaded. The app gets the installed packages
          (node_modules) of the folder; yours are never changed. Only this one address is reached.
        </p>
        <PasswordField {...secret.field} />
        <SettingRefusal problem={secret.problem} />
        <div className="bold-lw-acts">
          {appIn(folder) && (
            <button
              type="button"
              className="btn ghost"
              disabled={secret.busy}
              onClick={() => void secret.send(() => dropApp(agentId, folder), keep)}
            >
              Forget it
            </button>
          )}
          <button type="button" className="btn ghost" onClick={onClose}>
            Cancel
          </button>
          <button className="btn primary" disabled={!body || secret.busy}>
            {secret.busy ? 'Saving…' : 'Save'}
          </button>
        </div>
      </form>
    </Frame>
  )
}
