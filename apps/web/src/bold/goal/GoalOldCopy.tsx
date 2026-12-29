import { GoalOldCopySchema, type GoalOldCopy as OldCopy } from '@score/contract'
import { useCallback, useEffect, useId, useRef, useState } from 'react'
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
  /** What goes with it, as the server said it; null: not known yet. */
  const [copy, setCopy] = useState<OldCopy | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const at = `goals/${encodeURIComponent(goalId)}`
  useEffect(() => dialog.current?.showModal?.(), [])
  const look = useCallback(
    async (signal?: AbortSignal) =>
      GoalOldCopySchema.parse(await apiFetch(`${at}/old-copy`, { signal })),
    [at],
  )
  useEffect(() => {
    const gone = new AbortController()
    look(gone.signal)
      .then((found) => {
        if (!gone.signal.aborted) setCopy(found)
      })
      .catch((error: unknown) => {
        if (!gone.signal.aborted) setProblem(words(error))
      })
    return () => gone.abort()
  }, [look])
  const remove = async ({ seen }: OldCopy) => {
    setBusy(true)
    setProblem(null)
    try {
      await apiFetch(`${at}/remove-copy`, { method: 'POST', body: JSON.stringify({ seen }) })
      onClose()
    } catch (error) {
      let problem = words(error)
      if (error instanceof ApiError && error.code === 'unmerged_work') {
        problem = 'This has changed since you looked, so nothing was removed. Read it again.'
        // What was shown holds no more, so there is nothing to press until it is known anew.
        setCopy(null)
        await look().then(setCopy, (failed: unknown) => (problem = words(failed)))
      }
      setProblem(problem)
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
      {copy === null && problem === null && <p role="status">Looking for work in it…</p>}
      {copy !== null && (
        <p>{copy.lost ?? 'All work in it is merged.'} Your project stays as it is.</p>
      )}
      {problem !== null && (
        <p className="chat-rewind-warning" role="alert">
          {problem}
        </p>
      )}
      <div className="chat-rewind-actions" ref={requestPlace(`goal-remove-copy:${goalId}`)}>
        <button type="button" disabled={busy} onClick={onClose}>
          {copy?.lost ? 'Keep the copy' : 'Cancel'}
        </button>
        <button
          type="button"
          className="chat-rewind-primary"
          disabled={busy || copy === null}
          onClick={() => copy && void remove(copy)}
        >
          {busy ? 'Removing…' : 'Remove'}
        </button>
      </div>
    </dialog>
  )
}
