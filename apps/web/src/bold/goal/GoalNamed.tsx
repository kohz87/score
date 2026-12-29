import type { GoalNamedFile } from '@score/contract'
import { useState } from 'react'
import { ApiError, apiFetch } from '../../data/api.ts'
import { requestPlace } from '../room/press-guard.ts'

const SHOWN = 5

/**
 * Files that Score's commits leave out, or that keep a goal from being merged, as one of that name was brought along once. Only the
 * person can say that it is another one (decision 248).
 */
export function GoalNamed({
  goalId,
  files,
  held = false,
}: {
  goalId: string
  files: readonly GoalNamedFile[]
  /** An agent committed them. What must go out of the commits is said by the pause itself. */
  held?: boolean
}) {
  const shown = held ? files.filter(({ canSave }) => canSave) : files
  const more = shown.length - SHOWN
  return (
    <>
      {shown.slice(0, SHOWN).map((file) => (
        <NamedFile key={file.path} goalId={goalId} file={file} held={held} />
      ))}
      {more > 0 && (
        <p className="goal-quiet">
          {more} more {more === 1 ? 'file' : 'files'} of this kind
        </p>
      )}
    </>
  )
}

function NamedFile({
  goalId,
  file: { path, canSave },
  held,
}: {
  goalId: string
  file: GoalNamedFile
  held: boolean
}) {
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const save = () => {
    setBusy(true)
    setProblem(null)
    apiFetch(`goals/${encodeURIComponent(goalId)}/save-file`, {
      method: 'POST',
      body: JSON.stringify({ path }),
    })
      .catch((error: unknown) =>
        setProblem(error instanceof ApiError ? error.message : 'That didn’t work. Try again.'),
      )
      .finally(() => setBusy(false))
  }
  return (
    <div className="goal-named">
      <p>
        <span className="goal-mono">{path}</span> {held ? 'is in a commit' : 'wasn’t saved'}:{' '}
        {canSave
          ? 'a file of that name was brought along once.'
          : 'its name and text are those of a file that was brought along.'}
      </p>
      {canSave && (
        <button
          ref={requestPlace(`goal-named:${goalId}:${path}`)}
          type="button"
          className="btn sm"
          aria-label={`It’s another file, save it: ${path}`}
          disabled={busy}
          onClick={save}
        >
          It’s another file, save it
        </button>
      )}
      {problem !== null && (
        <p className="goal-error" role="alert">
          {problem}
        </p>
      )}
    </div>
  )
}
