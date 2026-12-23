import {
  CodeAuthorSchema,
  type AgentSummary,
  type CodeAuthor,
  type GitChange,
  type GitState,
} from '@score/contract'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useId, useState } from 'react'
import { agentDisplayName } from '../bold-agents.ts'
import { MoveFrame } from '../move-from-hermes/MoveFrame.tsx'
import { readAuthor, saveAuthor } from './code-git-api.ts'
import { NO_KEYS, sentenceOf } from './code-words.ts'
import { stagedOf } from './git-model.ts'
import { partsOfKey, type FolderKey } from './tabs-model.ts'
import type { GitActs } from './use-git-acts.ts'
import { useKeptText } from './use-kept-text.ts'

const AUTHOR = ['code', 'author'] as const

/** The message, and the commit of exactly the files that stand here as staged. */
export function CommitForm({
  folder,
  git,
  acts,
  waits,
  agent,
  onDraft,
}: {
  folder: FolderKey
  git: GitState
  acts: GitActs
  waits: boolean
  agent: AgentSummary | undefined
  onDraft: (words: string) => void
}) {
  const client = useQueryClient()
  const { root } = partsOfKey(folder)
  const [message, setMessage] = useKeptText(`score.code.message.${root}`)
  const author = useQuery({
    ...{ queryKey: AUTHOR, queryFn: ({ signal }) => readAuthor(signal), retry: false },
  })
  /** What waits for the name: the files as they were seen when Commit was pressed. */
  const [naming, setNaming] = useState<{ files: GitChange[]; head: string | null } | 'only' | null>(
    null,
  )
  const hint = useId()
  const staged = stagedOf(git)
  async function commit(files: GitChange[], head: string | null) {
    const text = message
    if (await acts.commit(files, text, head)) setMessage('')
  }
  async function press() {
    if (waits) return
    if (staged.length === 0) return acts.say('Tick the files to commit first.')
    if (message.trim() === '') return acts.say('Write a commit message.')
    const { head } = git
    const known = author.data ?? (await author.refetch()).data
    if (known === null) return setNaming({ files: staged, head })
    // Not known because it couldn't be read: the server says what is missing.
    await commit(staged, head)
  }
  return (
    <>
      <form
        className="code-commit"
        onSubmit={(event) => {
          event.preventDefault()
          void press()
        }}
      >
        <textarea
          className="field"
          rows={2}
          maxLength={20_000}
          aria-label="Commit message"
          aria-describedby={hint}
          placeholder="Commit message"
          readOnly={acts.busy === 'commit'}
          value={message}
          onChange={(event) => setMessage(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== 'Enter' || !(event.ctrlKey || event.metaKey) || event.repeat) return
            event.preventDefault()
            void press()
          }}
        />
        <span id={hint} className="code-quiet">
          {NO_KEYS}
        </span>
        <div className="code-commit-row">
          <button type="submit" className="code-pill" data-first aria-disabled={waits || undefined}>
            {acts.busy === 'commit' ? 'Committing…' : 'Commit staged'}
          </button>
          {agent && (
            <button
              type="button"
              className="code-pill"
              onClick={
                () =>
              onDraft('Please write a commit message for the staged changes in this folder. Don’t commit them; I do that in Code.') // prettier-ignore
              }
            >
              Ask {agentDisplayName(agent)} to write the message
            </button>
          )}
        </div>
        {git.hooks && <p>Repository checks (hooks) don’t run here.</p>}
        {author.data && (
          <p>
            You commit as {author.data.name}.{' '}
            <button type="button" className="link" onClick={() => setNaming('only')}>
              Change
            </button>
          </p>
        )}
      </form>
      {naming !== null && (
        <AuthorDialog
          now={author.data ?? null}
          commits={naming !== 'only'}
          onClose={() => setNaming(null)}
          onSaved={(saved) => {
            client.setQueryData(AUTHOR, saved)
            setNaming(null)
            if (naming !== 'only') void commit(naming.files, naming.head)
          }}
        />
      )}
    </>
  )
}

function AuthorDialog({
  now,
  commits,
  onSaved,
  onClose,
}: {
  now: CodeAuthor | null
  /** The commit that was pressed goes on once this is saved. */
  commits: boolean
  onSaved: (author: CodeAuthor | null) => void
  onClose: () => void
}) {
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
      onSaved(await saveAuthor(wanted.data))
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
