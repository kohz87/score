import { useState } from 'react'
import { ApiError } from '../../data/api.ts'
import { LoadProblem } from '../../components/LoadProblem.tsx'
import { SettingRow } from '../SettingRow.tsx'
import { AuthorDialog } from './AuthorDialog.tsx'
import { useAuthor } from './code-queries.ts'

/** Settings › Workspaces: whose name stands on commits made in Code. The same value as beside the commit there. */
export function CommitAuthorCard() {
  const author = useAuthor()
  const [open, setOpen] = useState(false)
  // A server without Code.
  if (author.error instanceof ApiError && author.error.status === 404) return null
  const now = author.data
  return (
    <section className="card" aria-label="Commits in Code">
      {author.isPending && <p role="status">Loading your name for commits…</p>}
      {author.isError && (
        <LoadProblem
          error={author.error}
          what="your name for commits"
          onRetry={() => void author.refetch()}
        />
      )}
      {author.isSuccess && (
        <SettingRow
          name="Your name on commits"
          hint={
            now
              ? `${now.name} · ${now.email}`
              : 'No name yet. Code asks for it at your first commit.'
          }
        >
          <button type="button" className="btn sm ghost" onClick={() => setOpen(true)}>
            {now ? 'Change' : 'Add your name'}
          </button>
        </SettingRow>
      )}
      {open && (
        <AuthorDialog
          now={now ?? null}
          commits={false}
          onSaved={() => setOpen(false)}
          onClose={() => setOpen(false)}
        />
      )}
    </section>
  )
}
