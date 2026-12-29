import {
  GoalGitLookSchema,
  GoalGitSetSchema,
  type GoalGit as Git,
  type GoalGitChoices,
  type GoalGitLook,
} from '@score/contract'
import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { ApiError, apiFetch } from '../../data/api.ts'
import { useTouchPhone } from '../../data/use-media.ts'
import { requestPlace } from '../room/press-guard.ts'
import { Look, many, type Choose } from './GoalGitLook.tsx'
import { GoalBefore } from './GoalBefore.tsx'
import type { GoalForm } from './use-goal-form.ts'
import type { GitDone, GitFolder, GoalGitState } from './use-goal-git.ts'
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

/**
 * Git of the folder a goal works from, under the line of that folder (decision 258): one row, there from the start and of one height, so
 * that nothing under it moves when an answer comes. The window stays with the folder it was opened for, whoever starts by then.
 */
export function GoalGit({
  goalId,
  state,
  form = null,
}: {
  goalId: string
  state: GoalGitState
  /** Null: there is nothing to choose any more. */
  form?: GoalForm | null
}) {
  const [open, setOpen] = useState<GitFolder | null>(null)
  if (state.off) return null
  return (
    <>
      <GitRow state={state} form={form} onSetUp={() => setOpen(state.at)} />
      {open && (
        <GitDialog
          {...{ goalId, starts: open.starts }}
          onDone={(saved) => state.set(open, saved).finally(() => setOpen(null))}
          onClose={() => setOpen(null)}
        />
      )}
    </>
  )
}

function GitRow({
  state: { at, place, git, done, looking: isFirst, again },
  form,
  onSetUp,
}: {
  state: GoalGitState
  form: GoalForm | null
  onSetUp: () => void
}) {
  const [looking, setLooking] = useState(false)
  const phone = useTouchPhone()
  const isReady = (
    <>
      {place && form && <GoalBefore key={at.folder} {...{ place, form }} />}
      <span className="goal-quiet goal-met" role={done ? 'status' : undefined}>
        ✓ Ready
      </span>
    </>
  )
  const lookAgain = (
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
  )
  if (done) {
    const out = done.out > 0 ? ` ${done.out.toLocaleString('en')} left out.` : ''
    return (
      <Row title="Git is set up" words={`${many(done.files)} saved.${out}`}>
        {isReady}
      </Row>
    )
  }
  if (isFirst)
    return (
      <Row title="Looking at this folder…" words="A goal needs Git in it.">
        <span />
      </Row>
    )
  if (git === null)
    return (
      <Row title="Git isn’t known yet" words="Score couldn’t look, so its copy may miss files.">
        {lookAgain}
      </Row>
    )
  if (git.state === 'ready' || git.state === 'made')
    return (
      <Row
        title="This folder has Git"
        words={git.state === 'made' ? 'Score made this folder.' : 'The goal gets a copy.'}
      >
        {isReady}
      </Row>
    )
  if (git.state === 'cant')
    return (
      <Row title="No Git for a goal here" words={git.why}>
        {lookAgain}
      </Row>
    )
  const [title, words] = MISSING[git.state]
  return (
    <Row title={title} words={words}>
      {phone ? (
        <span className="goal-quiet">Set it up on a computer.</span>
      ) : (
        <button type="button" className="btn sm" onClick={onSetUp}>
          Set up Git here
        </button>
      )}
    </Row>
  )
}

function Row({ title, words, children }: { title: string; words: string; children: ReactNode }) {
  return (
    <div className="goal-folds goal-git goal-at">
      <div className="goal-fold goal-home" role="group" aria-label={title}>
        <div>
          <b>{title}</b>
          <p className="goal-quiet">{words}</p>
        </div>
        <div className="goal-home-acts">{children}</div>
      </div>
    </div>
  )
}

type Asked = GoalGitChoices & { starts: string }
const lookAt = async (at: string, asked: Asked, signal?: AbortSignal) =>
  GoalGitLookSchema.parse(
    await apiFetch(`${at}/look`, { method: 'POST', body: JSON.stringify(asked), signal }),
  )
const NONE: GoalGitChoices = { save: [], leave: [] }

/** What would be saved and what not. The press saves exactly this; when the folder is another one by then, it is shown again. */
function GitDialog({
  goalId,
  starts,
  onDone,
  onClose,
}: {
  goalId: string
  /** The agent whose folder is shown. */
  starts: string
  onDone: (saved: GitDone) => Promise<void>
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
  const choices = useRef(NONE)
  const at = `goals/${encodeURIComponent(goalId)}/git`
  useEffect(() => {
    dialog.current?.showModal?.()
    cancel.current?.focus()
  }, [])
  useEffect(() => {
    const gone = new AbortController()
    lookAt(at, { ...choices.current, starts }, gone.signal)
      .then((body) => {
        if (!gone.signal.aborted) setLook(body)
      })
      .catch((error: unknown) => {
        if (!gone.signal.aborted) setProblem(wordsOf(error))
      })
    return () => gone.abort()
  }, [at, starts])
  /** Score looks again: what is shown after it is what the press saves. */
  const choose: Choose = async (list, name, isChosen) => {
    const others = choices.current[list].filter((one) => one !== name)
    const next = { ...choices.current, [list]: isChosen ? [...others, name] : others }
    setBusy(true)
    setProblem(null)
    try {
      setLook(await lookAt(at, { ...next, starts }))
      choices.current = next
    } catch (error) {
      setProblem(wordsOf(error))
    }
    setBusy(false)
  }
  const setUp = async ({ seen, folder }: GoalGitLook) => {
    setBusy(true)
    setSetting(true)
    setProblem(null)
    try {
      const body = JSON.stringify({ ...choices.current, starts, seen })
      const answer = GoalGitSetSchema.parse(await apiFetch(at, { method: 'POST', body }))
      if (answer.state === 'set') {
        const { files, out, loose } = answer
        if (loose.length === 0) return await onDone({ files, out })
        setSaved({ files, out })
        setProblem(`Git is set up. But your ignore lists don’t keep out ${named(loose)}, so a later save could take ${loose.length === 1 ? 'it' : 'them'}.`) // prettier-ignore
      } else if (answer.look.folder === folder) {
        setLook(answer.look)
        setProblem(
          'The folder changed since you looked, so nothing was saved. This is how it is now.',
        )
      } else {
        // What was chosen was meant for the other one.
        setLook(await lookAt(at, { ...NONE, starts }))
        choices.current = NONE
        setProblem('The goal has another folder now, so nothing was saved. This is that one.')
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
        if (saved) void onDone(saved)
        else if (!busy) onClose()
      }}
    >
      <h2 id={id}>Set up Git in this folder?</h2>
      {look === null && problem !== null ? (
        alert
      ) : (
        <Look {...{ look, choose, alert }} isBusy={busy || saved !== null} />
      )}
      <div className="chat-rewind-actions" ref={requestPlace(`goal-git:${goalId}`)}>
        {saved === null && (
          <button ref={cancel} type="button" disabled={busy} onClick={onClose}>
            Cancel
          </button>
        )}
        <button
          type="button"
          className="chat-rewind-primary"
          disabled={busy || look === null}
          onClick={() => void (saved ? onDone(saved) : look && setUp(look))}
        >
          {saved ? 'Close' : isSetting ? 'Setting up…' : 'Set up Git'}
        </button>
      </div>
    </dialog>
  )
}
