import {
  GoalGitLookSchema,
  GoalGitSetSchema,
  type GoalGit as Git,
  type GoalGitChoices,
  type GoalGitLook,
} from '@score/contract'
import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { ApiError, apiFetch } from '../../data/api.ts'
import { PHONE_QUERY, useMediaQuery } from '../../data/use-media.ts'
import { Look, many, type Choose } from './GoalGitLook.tsx'
import type { GitDone, GoalGitState } from './use-goal-git.ts'
import './goal-work.css'
import './goal-git.css'

const wordsOf = (error: unknown) =>
  error instanceof ApiError ? error.message : 'Score didn’t hear back. Look again before you go on.'

const named = (names: readonly string[]) =>
  `${names.slice(0, 3).map((name) => `“${name}”`).join(', ')}${names.length > 3 ? ` and ${names.length - 3} more` : ''}` // prettier-ignore

const MISSING: Record<Exclude<Git['state'], 'ready' | 'made' | 'cant'>, [string, string]> = {
  none: ['No Git here yet', 'A goal needs it to work in a copy.'],
  empty: ['Nothing is saved in Git here yet', 'A goal needs a first version to work in a copy.'],
}

/** Git of the folder a goal works from, under the line of that folder (decision 258). Nothing when it was there already. */
export function GoalGit({
  goalId,
  state: { git, done, set, again },
}: {
  goalId: string
  state: GoalGitState
}) {
  const [open, setOpen] = useState(false)
  const [looking, setLooking] = useState(false)
  const phone = useMediaQuery(PHONE_QUERY)
  if (done)
    return (
      <Row
        title="Git is set up"
        words={`${many(done.files)} saved.${done.out > 0 ? ` ${done.out.toLocaleString('en')} left out.` : ''}`}
      >
        <span className="goal-quiet goal-met" role="status">
          ✓ Ready
        </span>
      </Row>
    )
  if (git === null || git.state === 'ready') return null
  if (git.state === 'made')
    return <p className="goal-quiet">Score made this folder, so Git is already there.</p>
  if (git.state === 'cant')
    return (
      <Row title="No Git for a goal here" words={git.why}>
        <button
          type="button"
          className="btn ghost sm"
          disabled={looking}
          onClick={() => {
            setLooking(true)
            void again().finally(() => setLooking(false))
          }}
        >
          {looking ? 'Looking…' : 'Look again'}
        </button>
      </Row>
    )
  const [title, words] = MISSING[git.state]
  return (
    <>
      <Row title={title} words={phone ? `${words} Set it up on a computer.` : words}>
        {!phone && (
          <button type="button" className="btn sm" onClick={() => setOpen(true)}>
            Set up Git here
          </button>
        )}
      </Row>
      {open && (
        <GitDialog
          goalId={goalId}
          onDone={(saved) => {
            setOpen(false)
            set(saved)
          }}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  )
}

function Row({ title, words, children }: { title: string; words: string; children: ReactNode }) {
  return (
    <div className="goal-folds goal-git">
      <div className="goal-fold goal-home" role="group" aria-label={title}>
        <div>
          <b>{title}</b>
          <p className="goal-quiet">{words}</p>
        </div>
        {children && <div className="goal-home-acts">{children}</div>}
      </div>
    </div>
  )
}

const lookAt = async (at: string, choices: GoalGitChoices, signal?: AbortSignal) =>
  GoalGitLookSchema.parse(
    await apiFetch(`${at}/look`, { method: 'POST', body: JSON.stringify(choices), signal }),
  )

/** What would be saved and what not. The press saves exactly this; when the folder is another one by then, it is shown again. */
function GitDialog({
  goalId,
  onDone,
  onClose,
}: {
  goalId: string
  onDone: (saved: GitDone) => void
  onClose: () => void
}) {
  const id = useId()
  const dialog = useRef<HTMLDialogElement>(null)
  const cancel = useRef<HTMLButtonElement>(null)
  const [look, setLook] = useState<GoalGitLook | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [isSetting, setSetting] = useState(false)
  /** Set up, and there is still something to read. */
  const [saved, setSaved] = useState<GitDone | null>(null)
  /** Of what `look` shows. */
  const choices = useRef<GoalGitChoices>({ save: [], leave: [] })
  const at = `goals/${encodeURIComponent(goalId)}/git`
  useEffect(() => {
    dialog.current?.showModal?.()
    cancel.current?.focus()
  }, [])
  useEffect(() => {
    const gone = new AbortController()
    lookAt(at, choices.current, gone.signal)
      .then((body) => {
        if (!gone.signal.aborted) setLook(body)
      })
      .catch((error: unknown) => {
        if (!gone.signal.aborted) setProblem(wordsOf(error))
      })
    return () => gone.abort()
  }, [at])
  /** Score looks again: what is shown after it is what the press saves. */
  const choose: Choose = async (list, name, isChosen) => {
    const others = choices.current[list].filter((one) => one !== name)
    const next = { ...choices.current, [list]: isChosen ? [...others, name] : others }
    setBusy(true)
    setProblem(null)
    try {
      setLook(await lookAt(at, next))
      choices.current = next
    } catch (error) {
      setProblem(wordsOf(error))
    }
    setBusy(false)
  }
  const setUp = async ({ seen }: GoalGitLook) => {
    setBusy(true)
    setSetting(true)
    setProblem(null)
    try {
      const body = JSON.stringify({ ...choices.current, seen })
      const answer = GoalGitSetSchema.parse(await apiFetch(at, { method: 'POST', body }))
      if (answer.state === 'set') {
        const { files, out, loose } = answer
        if (loose.length === 0) return onDone({ files, out })
        setSaved({ files, out })
        setProblem(`Git is set up. But your ignore lists don’t keep out ${named(loose)}, so a later save could take ${loose.length === 1 ? 'it' : 'them'}.`) // prettier-ignore
      } else {
        setLook(answer.look)
        setProblem(
          'The folder changed since you looked, so nothing was saved. This is how it is now.',
        )
      }
    } catch (error) {
      setProblem(wordsOf(error))
    }
    setBusy(false)
    setSetting(false)
  }
  const alert = problem !== null && (
    <p className="chat-rewind-warning" role="alert">
      {problem}
    </p>
  )
  return (
    <dialog
      ref={dialog}
      open={typeof HTMLDialogElement.prototype.showModal !== 'function'}
      className="chat-rewind-dialog goal-git-ask"
      data-protected="any"
      aria-labelledby={id}
      onCancel={(event) => {
        event.preventDefault()
        if (saved) onDone(saved)
        else if (!busy) onClose()
      }}
    >
      <h2 id={id}>Set up Git in this folder?</h2>
      {look === null && problem !== null ? (
        alert
      ) : (
        <Look {...{ look, choose, alert }} isBusy={busy || saved !== null} />
      )}
      <div className="chat-rewind-actions">
        {saved === null && (
          <button ref={cancel} type="button" disabled={busy} onClick={onClose}>
            Cancel
          </button>
        )}
        <button
          type="button"
          className="chat-rewind-primary"
          disabled={busy || look === null}
          onClick={() => (saved ? onDone(saved) : look && void setUp(look))}
        >
          {saved ? 'Close' : isSetting ? 'Setting up…' : 'Set up Git'}
        </button>
      </div>
    </dialog>
  )
}
