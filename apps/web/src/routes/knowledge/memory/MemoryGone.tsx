import type { AgentMemory } from '@score/contract'
import { timeAgo } from '../knowledge-paths.ts'
import { knowledgeFailure, useKnowledgeActions } from '../knowledge-queries.ts'

/** Notes whose file another program took away, `git checkout` of an old commit among them. Score still has their text. */
export function MemoryGone({ name, gone }: { name: string; gone: AgentMemory['gone'] }) {
  const { restore } = useKnowledgeActions()
  if (gone.length === 0) return null
  return (
    <>
      <p className="kn-muted">
        These notes of {name} were taken away outside of Score. It keeps them for seven days.
      </p>
      <ul className="kn-mem-out" aria-label="Notes taken away outside of Score">
        {gone.map(({ path, name: called, at, version }) => (
          <li key={path}>
            <b>{called}</b>, {timeAgo(at)}{' '}
            <button
              type="button"
              className="kn-link-button"
              disabled={restore.isPending}
              aria-label={`Bring back ${called}`}
              onClick={() => restore.mutate({ path, commit: version })}
            >
              Bring it back
            </button>
          </li>
        ))}
      </ul>
      {restore.isError && <p role="alert">{knowledgeFailure(restore.error, 'bring it back')}</p>}
    </>
  )
}
