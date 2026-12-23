import { CodeAuthorSchema, type CodeAuthor } from '@score/contract'
import { useQueryClient } from '@tanstack/react-query'
import { useId, useState } from 'react'
import { MoveFrame } from '../move-from-hermes/MoveFrame.tsx'
import { saveAuthor } from './code-git-api.ts'
import { AUTHOR } from './code-queries.ts'
import { sentenceOf } from './code-words.ts'
import './code-form.css'

/** Whose name stands on commits made in Code: asked at the first commit, and to be changed there and in Settings. */
export function AuthorDialog({
  now,
  commits,
  onSaved,
  onClose,
}: {
  now: CodeAuthor | null
  /** The commit that was pressed goes on once this is saved. */
  commits: boolean
  onSaved: () => void
  onClose: () => void
}) {
  const client = useQueryClient()
  const [name, setName] = useState(now?.name ?? '')
  const [email, setEmail] = useState(now?.email ?? '')
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const form = useId()
  const wanted = CodeAuthorSchema.safeParse({ name, email })
  async function save() {
    if (busy || !wanted.success) return
    setBusy(true)
    setProblem(null)
    try {
      client.setQueryData(AUTHOR, await saveAuthor(wanted.data))
      onSaved()
    } catch (error) {
      setProblem(sentenceOf(error, 'Your name wasn’t saved. Try again.'))
      setBusy(false)
    }
  }
  return (
    <MoveFrame
      title="Whose name stands on your commits?"
      onClose={busy ? undefined : onClose}
      foot={
        <>
          <button type="button" className="btn ghost" disabled={busy} onClick={onClose}>
            Cancel
          </button>
          <button
            type="submit"
            form={form}
            className="btn primary"
            disabled={busy || !wanted.success}
          >
            {busy ? 'Saving…' : commits ? 'Save and commit' : 'Save'}
          </button>
        </>
      }
    >
      <form
        id={form}
        className="code-form"
        onSubmit={(event) => {
          event.preventDefault()
          void save()
        }}
      >
        <label>
          <span>Name</span>
          <input
            className="field"
            autoFocus
            autoComplete="name"
            maxLength={200}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </label>
        <label>
          <span>E-mail address</span>
          <input
            className="field"
            type="email"
            autoComplete="email"
            maxLength={200}
            value={email}
            onChange={(event) => setEmail(event.target.value)}
          />
        </label>
        <p>Git writes both into every commit you make in Code, and a push sends them along.</p>
        {problem && <p role="alert">{problem}</p>}
      </form>
    </MoveFrame>
  )
}
