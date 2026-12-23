import {
  CODE_OWN_PROGRAMS,
  type AgentSummary,
  type CodeAsk,
  type GitChange,
  type GitState,
} from '@score/contract'
import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router'
import { timeAgo } from '../../routes/knowledge/knowledge-paths.ts'
import { agentDisplayName } from '../bold-agents.ts'
import { boldOneToOneLink } from '../bold-links.ts'
import { BranchCard } from './BranchCard.tsx'
import { ChangesCard } from './ChangesCard.tsx'
import { draftFor } from './code-links.ts'
import { written } from './code-words.ts'
import type { Difference } from './git-model.ts'
import { partsOfKey, type FolderKey } from './tabs-model.ts'
import { useGitActs, type GitNews } from './use-git-acts.ts'

/** Git of one folder, as the prototype has it: the branch, the changes with their commit, the history. */
export function GitPanel({
  folder,
  git,
  reading,
  asks,
  agent,
  diff,
  onDiff,
  onAsk,
}: {
  folder: FolderKey
  git: GitState
  /** It is read anew: what is here stays, a little paler, and the buttons wait. */
  reading: boolean
  asks: readonly CodeAsk[]
  /** Who can be asked for help here. */
  agent: AgentSummary | undefined
  diff: string | null
  onDiff: (change: GitChange) => void
  onAsk: (id: string) => void
}) {
  const acts = useGitActs(folder)
  const navigate = useNavigate()
  const waits = reading || acts.waits
  const [failed, setFailed] = useState(false)
  const draft = async (words: string) => {
    if (!agent) return
    setFailed(false)
    try {
      await draftFor(agent.id, words)
      void navigate(boldOneToOneLink(agent.id))
    } catch {
      setFailed(true)
    }
  }
  const parts = { git, acts, waits, agent, onDraft: (words: string) => void draft(words) }
  return (
    <div className="code-side-in" data-waits={reading || undefined} aria-busy={reading}>
      {acts.news && <News key={acts.news.text} news={acts.news} onClose={acts.forget} />}
      {failed && agent && (
        <p className="code-news" data-bad role="alert">
          The chat with {agentDisplayName(agent)} couldn’t be opened. Try again.
        </p>
      )}
      {(git.programs || git.hooks) && <p className="code-quiet">{CODE_OWN_PROGRAMS}</p>}
      <BranchCard {...parts} folder={partsOfKey(folder).ref} asks={asks} onAsk={onAsk} />
      <ChangesCard {...parts} folder={folder} diff={diff} onDiff={onDiff} />
      <section className="card code-card" aria-label="History">
        <h3>History</h3>
        {git.log.length === 0 && <p>Nothing was committed yet.</p>}
        <ul>
          {git.log.map(({ id, subject, author, at }) => (
            <li key={id}>
              <span className="code-subject">
                <code>{id.slice(0, 7)}</code> {written(subject)}
              </span>
              <span className="code-quiet code-by">
                {written(author)} · {timeAgo(at)}
              </span>
            </li>
          ))}
        </ul>
      </section>
    </div>
  )
}

function News({ news, onClose }: { news: GitNews; onClose: () => void }) {
  const box = useRef<HTMLDivElement>(null)
  // The button that was pressed may stand far below it.
  useEffect(() => {
    // Newer browsers answer with a promise, which isn’t a way to clean up.
    void box.current?.scrollIntoView?.({ block: 'nearest' })
  }, [])
  return (
    <div
      ref={box}
      className="code-news"
      data-bad={news.bad || undefined}
      role={news.bad ? 'alert' : 'status'}
    >
      <div className="code-grow">
        <p>{news.text}</p>
        {news.changed && <Changed {...news.changed} />}
      </div>
      <button type="button" className="code-icon" aria-label="Close this message" onClick={onClose}>
        ×
      </button>
    </div>
  )
}

const NAMED = 5
function Changed({ branch, head, paths }: Difference) {
  if (!branch && !head && paths.length === 0) return null
  return (
    <>
      <p>
        {[
          ...(branch ? ['Another branch is checked out now.'] : []),
          ...(head ? ['The newest commit is another one.'] : []),
          ...(paths.length > 0 ? ['Different now:'] : []),
        ].join(' ')}
      </p>
      {paths.length > 0 && (
        <ul>
          {paths.slice(0, NAMED).map((path) => (
            <li key={path}>
              <code>{written(path)}</code>
            </li>
          ))}
          {paths.length > NAMED && <li>and {paths.length - NAMED} more</li>}
        </ul>
      )}
    </>
  )
}
