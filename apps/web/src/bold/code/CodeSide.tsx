import type { AgentSummary, CodeAsk, CodeFolder, GitChange, GitState } from '@score/contract'
import { useState } from 'react'
import { LoadProblem } from '../../components/LoadProblem.tsx'
import { GitPanel } from './GitPanel.tsx'
import { ReviewPanel } from './ReviewPanel.tsx'
import type { FolderKey } from './tabs-model.ts'
import './code-git.css'

/** The right side of Code: Git and Review. A folder without them has one sentence and no dead buttons. */
export function CodeSide({
  folder,
  folderKey,
  git,
  reading,
  error,
  onRetry,
  asks,
  agents,
  receivers,
  diff,
  onDiff,
  onAsk,
  onOpen,
}: {
  folder: CodeFolder
  folderKey: FolderKey
  git: GitState | undefined
  reading: boolean
  error: unknown
  onRetry: () => void
  asks: readonly CodeAsk[]
  agents: readonly AgentSummary[]
  /** Those that can read this folder. */
  receivers: readonly AgentSummary[]
  /** The file whose changes are in the middle. */
  diff: string | null
  onDiff: (change: GitChange) => void
  onAsk: (id: string) => void
  onOpen: (path: string, line: number) => void
}) {
  const [part, setPart] = useState<'git' | 'review'>('git')
  // One sentence for the folder: without Git the box doesn't matter.
  const reason = folder.git.reason ?? folder.box.reason
  if (reason !== null)
    return (
      <section className="card code-card">
        <h3>Git</h3>
        <p>{reason}</p>
      </section>
    )
  const problem = error ? (
    <LoadProblem className="code-news" error={error} what="the state of Git" onRetry={onRetry} />
  ) : null
  if (!git) return problem ?? <p role="status">Reading Git…</p>
  return (
    <>
      <div className="seg code-seg" role="group" aria-label="What to show">
        {(['git', 'review'] as const).map((one) => (
          <button
            key={one}
            type="button"
            className={part === one ? 'on' : undefined}
            aria-pressed={part === one}
            onClick={() => setPart(one)}
          >
            {one === 'git' ? 'Git' : 'Review'}
          </button>
        ))}
      </div>
      {problem}
      {part === 'git' ? (
        <GitPanel
          folder={folderKey}
          {...{ git, reading, asks, diff, onDiff, onAsk }}
          agent={receivers[0]}
        />
      ) : (
        <ReviewPanel folder={folder.ref} {...{ git, reading, agents, receivers, onOpen }} />
      )}
    </>
  )
}
