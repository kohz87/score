import { GoalOldCopySchema } from '@score/contract'
import { useEffect, useId, useRef, useState } from 'react'
import { ApiError, apiFetch } from '../../data/api.ts'
import { requestPlace } from '../room/press-guard.ts'

const words = (error: unknown) =>
  error instanceof ApiError ? error.message : 'That didn’t work. Try again.'

/** The copy that “Start clean” put aside: it stays until the person removes it (decision 247). */
export function GoalOldCopy({ goalId }: { goalId: string }) {
  const [open, setOpen] = useState(false)
  return (
    <p className="goal-quiet goal-old-copy">
      Old copy kept ·{' '}
      <button
        type="button"
        className="link"
        aria-label="Remove the old copy"
        onClick={() => setOpen(true)}
      >
        Remove
      </button>
      {open && <RemoveDialog goalId={goalId} onClose={() => setOpen(false)} />}
    </p>
  )
}

function RemoveDialog({ goalId, onClose }: { goalId: string; onClose: () => void }) {
  const id = useId()
  const dialog = useRef<HTMLDialogElement>(null)
  /** What goes with it, as the server said it; undefined: not known yet. */
  const [lost, setLost] = useState<string | null | undefined>(undefined)
  const [problem, setProblem] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const at = `goals/${encodeURIComponent(goalId)}`
  useEffect(() => dialog.current?.showModal?.(), [])
  useEffect(() => {
    const gone = new AbortController()
    apiFetch(`${at}/old-copy`, { signal: gone.signal })
      .then((body) => {
        if (!gone.signal.aborted) setLost(GoalOldCopySchema.parse(body).lost)
      })
      .catch((error: unknown) => {
        if (!gone.signal.aborted) setProblem(words(error))
      })
    return () => gone.abort()
  }, [at])
  const remove = async () => {
    setBusy(true)
    setProblem(null)
    try {
      await apiFetch(`${at}/remove-copy`, { method: 'POST', body: JSON.stringify({ lost }) })
      onClose()
    } catch (error) {
      if (error instanceof ApiError && error.code === 'unmerged_work') {
        setLost(error.message)
        setProblem('This has changed since you looked, so nothing was removed. Read it again.')
      } else setProblem(words(error))
      setBusy(false)
    }
  }
  return (
    <dialog
      ref={dialog}
      open={typeof HTMLDialogElement.prototype.showModal !== 'function'}
      className="chat-rewind-dialog"
      data-protected="any"
      aria-labelledby={id}
      onCancel={(event) => {
        event.preventDefault()
        if (!busy) onClose()
      }}
    >
      <h2 id={id}>Remove the old copy?</h2>
      {lost === undefined && problem === null && <p role="status">Looking for work in it…</p>}
      {lost === null && <p>All work in it is merged. Your project stays as it is.</p>}
      {lost && <p>{lost} Your project stays as it is.</p>}
      {problem !== null && (
        <p className="chat-rewind-warning" role="alert">
          {problem}
        </p>
      )}
      <div className="chat-rewind-actions" ref={requestPlace(`goal-remove-copy:${goalId}`)}>
        <button type="button" disabled={busy} onClick={onClose}>
          Cancel
        </button>
        <button
          type="button"
          className="chat-rewind-primary"
          disabled={busy || lost === undefined}
          onClick={() => void remove()}
        >
          {busy ? 'Removing…' : 'Remove'}
        </button>
      </div>
    </dialog>
  )
}
