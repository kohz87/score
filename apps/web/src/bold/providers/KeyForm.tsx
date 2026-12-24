import { KeyReadersResponseSchema, type PutModelKeyRequest } from '@score/contract'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { Link } from 'react-router'
import { ApiError } from '../../data/api.ts'
import { providerProblem, type ProviderProblem } from './provider-errors.ts'
import { keyReadersQuery } from './provider-queries.ts'
import { readersLine, readersMark } from './providers-model.ts'

const KEY = /^[\x21-\x7e]{16,512}$/

/** What the key is for. Neither function may keep what it is given: not in a cache, not in a mutation. */
export interface KeyTarget {
  label: string
  /** What it is called there; else "key". */
  noun?: 'token'
  /** A key is there, so it can be removed. */
  stored: boolean
  save(this: void, body: PutModelKeyRequest): Promise<unknown>
  remove(this: void, password: string): Promise<unknown>
}

/**
 * A key for one endpoint or search service, with the security password and one tick for everyone who could read it. Key and password live in
 * this component's state alone, never in a cache: both leave it after every answer, except that the key stays when only
 * the list of readers is new. The list agreed to is the one that was on screen at the tick.
 */
export function KeyForm({
  target,
  onDone,
  onClose,
}: {
  target: KeyTarget
  onDone: (what: 'saved' | 'removed') => void
  onClose: () => void
}) {
  const client = useQueryClient()
  const readers = useQuery(keyReadersQuery)
  const [key, setKey] = useState('')
  const [password, setPassword] = useState('')
  const [ticked, setTicked] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<ProviderProblem | null>(null)
  const keyField = useRef<HTMLInputElement>(null)
  const passwordField = useRef<HTMLInputElement>(null)
  const id = useId()
  const { noun = 'key' } = target
  useEffect(() => keyField.current?.focus(), [])

  const list = readers.isError ? undefined : readers.data
  const mark = list && readersMark(list)
  const accepted = list !== undefined && (list.length === 0 || ticked === mark)
  const ready = KEY.test(key) && password !== '' && accepted && !busy

  /** The fields are read, not driven: React would copy a driven field's text into the page's markup. */
  function forget() {
    setKey('')
    setPassword('')
    for (const field of [keyField, passwordField]) if (field.current) field.current.value = ''
  }
  async function run(what: 'saved' | 'removed', send: () => Promise<unknown>) {
    setBusy(true)
    setProblem(null)
    try {
      await send()
      forget()
      onDone(what)
    } catch (error) {
      const changed = error instanceof ApiError && error.code === 'readers_changed'
      setTicked(null)
      if (changed) {
        const now = KeyReadersResponseSchema.safeParse({ items: error.details })
        if (now.success) client.setQueryData(keyReadersQuery.queryKey, now.data.items)
        else void readers.refetch()
      } else forget()
      setProblem(providerProblem(error, 'key'))
    } finally {
      setBusy(false)
    }
  }
  function submit(event: FormEvent) {
    event.preventDefault()
    if (!ready || !list) return
    const body = { key, password, acceptReaders: list.map((reader) => reader.agentId) }
    void run('saved', () => target.save(body))
  }

  const problemAt = (...fields: ProviderProblem['field'][]) =>
    problem && fields.includes(problem.field) ? (
      <p role="alert" id={`${id}-${problem.field}`}>
        {problem.text}
      </p>
    ) : null
  const describedBy = (field: ProviderProblem['field']) =>
    problem?.field === field ? `${id}-${field}` : undefined

  return (
    <form
      className="bold-key-panel"
      data-protected="block"
      aria-label={`${noun === 'token' ? 'Token' : 'Key'} for ${target.label}`}
      autoComplete="off"
      onSubmit={submit}
    >
      <div className="bold-key-fields">
        <label>
          <span className="lab">{noun === 'token' ? 'Token' : 'API key'}</span>
          <input
            ref={keyField}
            className="field"
            type="password"
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
            maxLength={512}
            aria-describedby={describedBy('key')}
            onChange={(event) => setKey(event.target.value)}
          />
        </label>
        {key !== '' && !KEY.test(key) && (
          <p className="small muted">
            A {noun} has 16 to 512 letters, digits and signs, without spaces.
          </p>
        )}
        {problemAt('key')}
        <label>
          <span className="lab">Security password</span>
          <input
            ref={passwordField}
            className="field"
            type="password"
            autoComplete="off"
            maxLength={1024}
            aria-describedby={describedBy('password')}
            onChange={(event) => setPassword(event.target.value)}
          />
        </label>
        {problemAt('password')}
        {problem?.setPassword && (
          <Link className="link" to="/b/settings/security">
            Open Remote access and security
          </Link>
        )}
      </div>
      <div className="bold-key-readers" role="group" aria-label="Who could read this key">
        {readers.isPending && <p role="status">Checking who could read this key…</p>}
        {readers.isError && (
          <>
            <p role="alert">{providerProblem(readers.error, 'key').text}</p>
            <button type="button" className="btn sm" onClick={() => void readers.refetch()}>
              Check again
            </button>
          </>
        )}
        {list && <p>{readersLine(list)}</p>}
        {problemAt('readers')}
        {list && list.length > 0 && (
          <label className="check">
            <input
              type="checkbox"
              checked={ticked === mark}
              onChange={(event) => setTicked(event.target.checked ? mark! : null)}
            />
            I accept that
          </label>
        )}
      </div>
      {problemAt('form')}
      <p className="small muted">
        A {noun} is stored encrypted on the Score server and never shown again.
      </p>
      <div className="row wrap">
        <button type="submit" className="btn primary" disabled={!ready}>
          {busy ? 'Working…' : `Save ${noun}`}
        </button>
        <button type="button" className="btn ghost" onClick={onClose}>
          Cancel
        </button>
        {target.stored && (
          <button
            type="button"
            className="btn ghost bold-key-remove"
            disabled={password === '' || busy}
            title={password === '' ? 'Type your security password first' : undefined}
            onClick={() => void run('removed', () => target.remove(password))}
          >
            Remove this key
          </button>
        )}
      </div>
    </form>
  )
}
