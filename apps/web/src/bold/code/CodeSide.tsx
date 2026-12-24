import type { AgentSummary, CodeAsk, CodeFolder, GitChange, GitState } from '@score/contract'
import type { ReactNode } from 'react'
import { LoadProblem } from '../../components/LoadProblem.tsx'
import { remembered } from './code-links.ts'
import { GitPanel } from './GitPanel.tsx'
import { ReviewPanel } from './ReviewPanel.tsx'
import type { FolderKey } from './tabs-model.ts'
import './code-git.css'

export type SidePart = 'agent' | 'git' | 'review'
const NAMES: Record<SidePart, string> = { agent: 'Agent', git: 'Git', review: 'Review' }
/** What was shown last on this device. */
export const partShownLast = (): SidePart => {
  const last = remembered('part')
  return last === 'git' || last === 'review' ? last : 'agent'
}

/** The right side of Code: an agent, Git and Review. Without Git one sentence stands in its place, and Review isn't there. */
export function CodeSide({
  part: wanted,
  onPart,
  agent,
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
  part: SidePart
  onPart: (part: SidePart) => void
  /** The part with the agent; null when the folder can't be opened. */
  agent: ReactNode | null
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
  // One sentence for the folder: without Git the box doesn't matter.
  const reason = folder.git.reason ?? folder.box.reason
  const sentence = reason !== null && (
    <section className="card code-card">
      <h3>Git</h3>
      <p>{reason}</p>
    </section>
  )
  if (agent === null && sentence) return sentence
  const all: SidePart[] = [
    ...(agent === null ? [] : (['agent'] as const)),
    ...(sentence ? (['git'] as const) : (['git', 'review'] as const)),
  ]
  const part = all.includes(wanted) ? wanted : 'git'
  const problem = error ? (
    <LoadProblem className="code-news" error={error} what="the state of Git" onRetry={onRetry} />
  ) : null
  return (
    <>
      <div className="seg code-seg" role="group" aria-label="What to show">
        {all.map((one) => (
          <button
            key={one}
            type="button"
            className={part === one ? 'on' : undefined}
            aria-pressed={part === one}
            onClick={() => onPart(one)}
          >
            {NAMES[one]}
          </button>
        ))}
      </div>
      {part === 'agent' ? (
        agent
      ) : (
        <>
          {sentence || problem}
          {!sentence && !git && !problem && <p role="status">Reading Git…</p>}
          {!sentence && git && gitPart(git)}
        </>
      )}
    </>
  )
  function gitPart(git: GitState) {
    return part === 'git' ? (
      <GitPanel
        folder={folderKey}
        {...{ git, reading, asks, diff, onDiff, onAsk }}
        agent={receivers[0]}
      />
    ) : (
      <ReviewPanel folder={folder.ref} {...{ git, reading, agents, receivers, onOpen }} />
    )
  }
}
