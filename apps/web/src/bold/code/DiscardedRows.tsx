import { useState } from 'react'
import { useDiscarded } from './code-queries.ts'
import { nameOf, written } from './code-words.ts'
import { hiddenIn, hide, type Discarded } from './discarded.ts'
import { partsOfKey, type FolderKey } from './tabs-model.ts'
import type { GitActs } from './use-git-acts.ts'

/** More would push the commit out of sight. */
const SHOWN = 3
const whatOf = ({ path, count }: Discarded) =>
  written(nameOf(path)) + (count > 1 ? ` and ${count - 1} more` : '')

/** The ways back of what was discarded, the newest first. */
export function DiscardedRows({
  folder,
  acts,
  waits,
}: {
  folder: FolderKey
  acts: GitActs
  waits: boolean
}) {
  const { root } = partsOfKey(folder)
  const list = useDiscarded(folder).data ?? []
  const [hidden, setHidden] = useState(() => hiddenIn(root))
  const [all, setAll] = useState(false)
  const there = list.filter(({ id }) => !hidden.includes(id))
  const shown = all ? there : there.slice(0, SHOWN)
  return (
    <>
      {shown.map((one) => (
        <div key={one.id} className="code-undo" role="status">
          <span className="code-grow">
            Discarded the changes to <code>{whatOf(one)}</code>
          </span>
          <button
            type="button"
            className="code-pill"
            aria-disabled={waits || undefined}
            onClick={() => !waits && void acts.undo(one)}
          >
            Undo
          </button>
          <button
            type="button"
            className="code-icon"
            title="Hide it here"
            aria-label={`Hide the way back of ${whatOf(one)}`}
            onClick={() => setHidden(hide(root, one.id, list))}
          >
            ×
          </button>
        </div>
      ))}
      {there.length > shown.length && (
        <button type="button" className="code-pill" onClick={() => setAll(true)}>
          Show {there.length - shown.length} more discarded
        </button>
      )}
    </>
  )
}
