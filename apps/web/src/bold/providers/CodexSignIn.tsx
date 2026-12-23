import type { CodingSignInRun } from '@score/contract'
import { Fragment, useEffect, useId, useRef, useState } from 'react'
import { Link } from 'react-router'
import { ApiError } from '../../data/api.ts'
import { copyText, selectText } from '../../data/clipboard.ts'
import { OUTCOME_TEXT, validFor } from './sign-in-model.ts'
import { useCodexSignIn } from './sign-in-queries.ts'
import './sign-in.css'

/**
 * "Sign in with ChatGPT" for Codex (RT.CX-1), in Settings › Connections and in Add an agent. A group and not a form: in the
 * dialog it stands inside one. The sign-in lives on the server, so closing this leaves it running and it is found again.
 */
export function CodexSignIn({ saysSignedIn = false }: { saysSignedIn?: boolean }) {
  const { query, start, cancel, checkAgain } = useCodexSignIn()
  const [asking, setAsking] = useState(false)
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<{ text: string; setPassword: boolean } | null>(null)
  const [closed, setClosed] = useState<string | null>(null)
  const panel = useRef<HTMLDivElement>(null)
  const field = useRef<HTMLInputElement>(null)
  const id = useId()
  useEffect(() => {
    if (asking) field.current?.focus()
  }, [asking])

  /** What was pressed goes away with its answer, so the focus moves to the panel instead of getting lost. */
  async function act(send: () => Promise<unknown>) {
    setBusy(true)
    setProblem(null)
    try {
      await send()
      setAsking(false)
      panel.current?.focus()
    } catch (error) {
      setProblem({
        text: error instanceof ApiError ? error.message : 'Score didn’t answer. Try again.',
        setPassword: error instanceof ApiError && error.code === 'password_not_set',
      })
    } finally {
      // The field is read, not driven: React would copy a driven field's text into the page's markup.
      setPassword('')
      if (field.current) field.current.value = ''
      setBusy(false)
    }
  }
  const begin = () => {
    if (password !== '' && !busy) void act(() => start(password))
  }

  if (query.isPending) return null
  const status = query.data?.status ?? 'unknown'
  const run = query.data?.run ?? null
  const ended = run?.state === 'ended' && run.id !== closed ? run : null
  const live = run && run.state !== 'ended' ? run : null
  if (status === 'signed_in' && !live)
    return saysSignedIn || ended ? (
      <p className="small muted bold-sign-in-done" role="status">
        Codex is signed in.
      </p>
    ) : null

  return (
    <div
      ref={panel}
      className="bold-sign-in"
      role="group"
      aria-label="Sign in to Codex"
      tabIndex={-1}
      data-protected="block"
    >
      {live ? (
        <Running run={live} busy={busy} onCancel={() => void act(() => cancel(live.id))} />
      ) : (
        <>
          <p role={ended ? 'status' : undefined}>
            {ended && <b>{OUTCOME_TEXT[ended.outcome]} </b>}
            {status === 'signed_out'
              ? 'Codex isn’t signed in on this computer.'
              : query.error instanceof ApiError
                ? query.error.message
                : 'Score couldn’t check whether Codex is signed in. If it is, starting this signs it out first.'}
          </p>
          {asking ? (
            <>
              <label className="bold-sign-in-password">
                <span className="lab">Security password</span>
                <input
                  ref={field}
                  className="field"
                  type="password"
                  autoComplete="off"
                  maxLength={1024}
                  aria-describedby={problem ? `${id}-problem` : undefined}
                  onChange={(event) => setPassword(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key !== 'Enter') return
                    // Never the form around it.
                    event.preventDefault()
                    begin()
                  }}
                />
              </label>
              <p className="small muted">
                Codex agents will use the ChatGPT account you sign in with, and its plan.
              </p>
            </>
          ) : null}
          {problem && (
            <p role="alert" id={`${id}-problem`}>
              {problem.text}{' '}
              {problem.setPassword && (
                <Link className="link" to="/b/settings/security">
                  Open Remote access and security
                </Link>
              )}
            </p>
          )}
          <div className="row wrap">
            {asking ? (
              <>
                <button
                  type="button"
                  className="btn primary"
                  disabled={password === '' || busy}
                  onClick={begin}
                >
                  {busy ? 'Starting…' : 'Get a code'}
                </button>
                <button
                  type="button"
                  className="btn ghost"
                  disabled={busy}
                  onClick={() => {
                    setAsking(false)
                    setPassword('')
                    setProblem(null)
                    panel.current?.focus()
                  }}
                >
                  Not now
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  className="btn primary"
                  onClick={() => {
                    setProblem(null)
                    setClosed(run?.id ?? null)
                    setAsking(true)
                  }}
                >
                  Sign in with ChatGPT
                </button>
                <button
                  type="button"
                  className="btn ghost"
                  disabled={busy}
                  onClick={() => void act(checkAgain)}
                >
                  {busy ? 'Checking…' : 'Check again'}
                </button>
              </>
            )}
          </div>
        </>
      )}
      {live && problem && <p role="alert">{problem.text}</p>}
    </div>
  )
}

function Running({
  run,
  busy,
  onCancel,
}: {
  run: Exclude<CodingSignInRun, { state: 'ended' }>
  busy: boolean
  onCancel: () => void
}) {
  const code = useRef<HTMLElement>(null)
  const [copied, setCopied] = useState<'yes' | 'no' | null>(null)
  if (run.state !== 'waiting')
    return (
      <>
        <p role="status">
          {run.state === 'starting' ? 'Asking Codex for a code…' : 'Finishing the sign-in…'}
        </p>
        {run.state === 'starting' && (
          <div className="row wrap">
            <button type="button" className="btn ghost" disabled={busy} onClick={onCancel}>
              Cancel
            </button>
          </div>
        )}
      </>
    )
  const copy = async () => {
    const done = await copyText(run.code)
    if (!done) selectText(code.current)
    setCopied(done ? 'yes' : 'no')
  }
  return (
    <>
      <ol className="bold-sign-in-steps">
        <li>
          <span>Open this page and sign in to ChatGPT.</span>
          <a href={run.address} target="_blank" rel="noopener noreferrer">
            {run.address
              .replace('https://', '')
              .split('/')
              .map((part, index) => (
                <Fragment key={index}>
                  {index > 0 && '/'}
                  {index > 0 && <wbr />}
                  {part}
                </Fragment>
              ))}
            <span className="bold-sr-only"> (opens a new tab)</span>
            <span aria-hidden="true"> ↗</span>
          </a>
        </li>
        <li>
          <span>Type this code there.</span>
          <span className="bold-sign-in-code">
            <code ref={code} aria-label="One-time code">
              {run.code}
            </code>
            <button type="button" className="btn sm" onClick={() => void copy()}>
              {copied === 'yes' ? 'Copied' : 'Copy'}
            </button>
          </span>
          {copied === 'no' && (
            <span className="small" role="status">
              The code is selected. Press Ctrl+C to copy it.
            </span>
          )}
        </li>
      </ol>
      <p className="small muted">
        {validFor(run.secondsLeft)} Give it to nobody. If ChatGPT says device code login isn’t
        allowed, turn it on in its security settings.
      </p>
      <div className="row wrap">
        <span role="status" className="muted">
          Waiting for you to finish there…
        </span>
        <button type="button" className="btn ghost" disabled={busy} onClick={onCancel}>
          Cancel
        </button>
      </div>
    </>
  )
}
