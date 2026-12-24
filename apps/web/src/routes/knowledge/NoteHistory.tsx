import type { AgentSummary } from '@score/contract'
import { useState } from 'react'
import { MarkdownEditor } from './MarkdownEditor.tsx'
import { AuthorLabel } from './NoteAbout.tsx'
import { NoteFold } from './NoteFold.tsx'
import { collapseDataUris } from './knowledge-images.ts'
import { ForgetLineDialog } from './memory/MemoryDialogs.tsx'
import { isMemory, readerOf } from './memory/memory-places.ts'
import { lineDiff } from './line-diff.ts'
import {
  knowledgeFailure,
  useHistory,
  useKnowledgeActions,
  useKnowledgeTree,
  useVersion,
} from './knowledge-queries.ts'
import { timeAgo } from './knowledge-paths.ts'

/** Earlier versions of a note: look at one, compare it, restore it. */
export function NoteHistory({
  path,
  versioned,
  currentBody,
  agents,
  onSaveFirst,
  onRestored,
}: {
  path: string
  versioned: boolean
  currentBody: string
  agents: AgentSummary[]
  /** Saves what is typed; false when that failed. */
  onSaveFirst: () => Promise<boolean>
  onRestored: () => void
}) {
  const [open, setOpen] = useState(false)
  // Read only when someone looks: most visits to a note never open it.
  const history = useHistory(path, open)
  const actions = useKnowledgeActions()
  const tree = useKnowledgeTree().data
  const [forgetting, setForgetting] = useState(false)
  const [commit, setCommit] = useState<string | null>(null)
  const [showDiff, setShowDiff] = useState(false)
  const version = useVersion(path, commit)
  const items = history.data ?? []
  return (
    <NoteFold title="History" open={open} onToggle={() => setOpen(!open)}>
      {history.isPending && <p role="status">Loading history…</p>}
      {history.isError && <p role="alert">History is not available.</p>}
      {!versioned && (
        <p className="kn-muted" data-testid="history-not-kept">
          This note isn’t kept in history: .gitignore excludes this folder, so Score saves it
          without earlier versions.
        </p>
      )}
      {versioned && history.data && items.length === 0 && (
        <p className="kn-muted">No saved versions yet, or git is not available.</p>
      )}
      {isMemory(tree, path) && items.length > 0 && (
        <>
          <p className="kn-muted">
            What you correct stays here as an older version until the note, or that line, is
            forgotten.
          </p>
          <button
            type="button"
            className="kn-link-button kn-mem-line-forget"
            onClick={() => setForgetting(true)}
          >
            Forget a line…
          </button>
        </>
      )}
      {forgetting && (
        <ForgetLineDialog
          path={path}
          reader={readerOf(tree, agents, path)}
          before={onSaveFirst}
          onDone={() => {
            setForgetting(false)
            setCommit(null)
            onRestored()
          }}
          onClose={() => setForgetting(false)}
        />
      )}
      <ol className="kn-history-list">
        {items.map((item) => (
          <li key={item.commit} aria-current={item.commit === commit ? 'true' : undefined}>
            <button
              type="button"
              className="kn-link-button"
              onClick={() => {
                setCommit(item.commit === commit ? null : item.commit)
                setShowDiff(false)
              }}
            >
              {item.message || item.commit.slice(0, 7)}
            </button>
            <span className="kn-muted">
              <AuthorLabel author={item.author} agents={agents} /> · {timeAgo(item.at)}
            </span>
          </li>
        ))}
      </ol>
      {commit && (
        <div className="kn-version" role="region" aria-label={`Version ${commit.slice(0, 7)}`}>
          {version.isPending && <p role="status">Loading version…</p>}
          {version.isError && <p role="alert">Couldn’t load that version.</p>}
          {version.data && (
            <>
              <div className="kn-actions">
                <button type="button" onClick={() => setShowDiff((value) => !value)}>
                  {showDiff ? 'Show version' : 'Compare with current'}
                </button>
                <button
                  type="button"
                  className="kn-primary"
                  disabled={actions.restore.isPending}
                  onClick={() =>
                    actions.restore.mutate({ path, commit }, { onSuccess: () => onRestored() })
                  }
                >
                  Restore this version
                </button>
              </div>
              {actions.restore.isError && (
                <p role="alert">{knowledgeFailure(actions.restore.error, 'restore it')}</p>
              )}
              {showDiff ? (
                <DiffView before={version.data.body} after={currentBody} />
              ) : (
                // The saved version in the same editor, read-only: formatted, images shown, nothing to type in.
                <div className="kn-version-body">
                  <MarkdownEditor
                    key={commit}
                    initial={version.data.body}
                    label={`Version ${commit.slice(0, 7)} of ${path}`}
                    notes={() => []}
                    onChange={() => undefined}
                    readOnly
                  />
                </div>
              )}
            </>
          )}
        </div>
      )}
    </NoteFold>
  )
}

export function DiffView({ before, after }: { before: string; after: string }) {
  const lines = lineDiff(before, after)
  const changed = lines.some((line) => line.kind !== 'same')
  if (!changed) return <p className="kn-muted">No differences.</p>
  return (
    <pre className="kn-diff" aria-label="Differences">
      {lines.map((line, index) => (
        <div key={index} className={`kn-diff-${line.kind}`}>
          <span aria-hidden="true">
            {line.kind === 'added' ? '+ ' : line.kind === 'removed' ? '- ' : '  '}
          </span>
          <span className="kn-sr">
            {line.kind === 'added' ? 'Added: ' : line.kind === 'removed' ? 'Removed: ' : ''}
          </span>
          {collapseDataUris(line.text) || ' '}
        </div>
      ))}
    </pre>
  )
}
