import type { AgentSummary, GitChange, GitState } from '@score/contract'
import { useId, useState } from 'react'
import { agentDisplayName } from '../bold-agents.ts'
import { AuthorDialog } from './AuthorDialog.tsx'
import { useAuthor, useTabs } from './code-queries.ts'
import { NO_KEYS } from './code-words.ts'
import { stagedOf } from './git-model.ts'
import { fileOf, isUnsaved, partsOfKey, type FolderKey } from './tabs-model.ts'
import { UnsavedDialog } from './UnsavedDialog.tsx'
import type { GitActs } from './use-git-acts.ts'
import { useKeptText } from './use-kept-text.ts'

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
  const { root } = partsOfKey(folder)
  const [message, setMessage] = useKeptText(`score.code.message.${root}`)
  const author = useAuthor()
  /** What waits for the name: the files as they were seen when Commit was pressed. */
  const [naming, setNaming] = useState<{ files: GitChange[]; head: string | null } | 'only' | null>(
    null,
  )
  /** The text of these staged files is only in their tabs. */
  const [unsaved, setUnsaved] = useState<{ files: GitChange[]; head: string | null; paths: string[] } | null>(null) // prettier-ignore
  const { session, model } = useTabs()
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
    const paths = staged.flatMap(({ path }) => {
      const file = fileOf(model, folder, path)
      return file && isUnsaved(file) ? [path] : []
    })
    if (paths.length > 0) return setUnsaved({ files: staged, head, paths })
    await named(staged, head)
  }
  async function named(files: GitChange[], head: string | null) {
    const known = author.data ?? (await author.refetch()).data
    if (known === null) return setNaming({ files, head })
    // Not known because it couldn't be read: the server says what is missing.
    await commit(files, head)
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
      {unsaved && (
        <UnsavedDialog
          paths={unsaved.paths}
          onClose={() => setUnsaved(null)}
          onWithout={() => {
            setUnsaved(null)
            void named(unsaved.files, unsaved.head)
          }}
          onSave={() => {
            setUnsaved(null)
            void acts.saveFirst(session, unsaved, unsaved.paths).then((ready) => {
              if (ready) void named(ready.files, ready.head)
            })
          }}
        />
      )}
      {naming !== null && (
        <AuthorDialog
          now={author.data ?? null}
          commits={naming !== 'only'}
          onClose={() => setNaming(null)}
          onSaved={() => {
            setNaming(null)
            if (naming !== 'only') void commit(naming.files, naming.head)
          }}
        />
      )}
    </>
  )
}
