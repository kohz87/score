import type { CodeFolder, GitState } from '@score/contract'
import { LoadProblem } from '../../components/LoadProblem.tsx'
import { timeAgo } from '../../routes/knowledge/knowledge-paths.ts'
import { written } from './code-words.ts'

const SHOWN = 100

/** The place of Git and Review. RT.U4-8 builds them; until then it shows what is changed and what was committed, to read. */
export function CodeSide({
  folder,
  git,
  error,
  onRetry,
  onOpen,
}: {
  folder: CodeFolder
  git: GitState | undefined
  error: unknown
  onRetry: () => void
  onOpen: (path: string) => void
}) {
  // One sentence for the folder: without Git the box doesn't matter.
  const reason = folder.git.reason ?? folder.box.reason
  if (reason !== null)
    return (
      <section className="card code-card">
        <h3>Git</h3>
        <p>{reason}</p>
      </section>
    )
  if (!git)
    return error ? (
      <LoadProblem error={error} what="the state of Git" onRetry={onRetry} />
    ) : (
      <p role="status">Reading Git…</p>
    )
  const { changes, notShown, log } = git
  const left = notShown + Math.max(0, changes.length - SHOWN)
  return (
    <>
      <section className="card code-card">
        <h3>
          Changes <span className="code-quiet">{changes.length + notShown}</span>
        </h3>
        {changes.length === 0 && notShown === 0 && <p>No changes.</p>}
        <ul>
          {changes.slice(0, SHOWN).map(({ path, kind, submodule }) => (
            <li key={path}>
              {kind === 'removed' || submodule ? (
                <span className="code-path">
                  {written(path)}{' '}
                  <span className="code-quiet">{submodule ? 'submodule' : 'deleted'}</span>
                </span>
              ) : (
                <button type="button" className="code-path" onClick={() => onOpen(path)}>
                  {written(path)}
                </button>
              )}
            </li>
          ))}
        </ul>
        {left > 0 && <p>And {left} more.</p>}
      </section>
      <section className="card code-card">
        <h3>History</h3>
        {log.length === 0 && <p>Nothing was committed yet.</p>}
        <ul>
          {log.map(({ id, subject, author, at }) => (
            <li key={id}>
              <code>{id.slice(0, 7)}</code> {written(subject)}
              <span className="code-quiet code-by">
                {written(author)} · {timeAgo(at)}
              </span>
            </li>
          ))}
        </ul>
      </section>
    </>
  )
}
