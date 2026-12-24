import { useQuery } from '@tanstack/react-query'
import { CodeRunDiffSchema } from '@score/contract'
import { LoadProblem } from '../../components/LoadProblem.tsx'
import { apiFetch } from '../../data/api.ts'
import { written } from './code-words.ts'
import { DiffLines } from './DiffLines.tsx'
import './code-diff.css'

/** What one answer of an agent changed in a file, in the place of the editor (RT.U4-13). */
export function RunDiffView({
  messageId,
  path,
  onBack,
}: {
  messageId: string
  path: string
  onBack: () => void
}) {
  const address = `code/messages/${encodeURIComponent(messageId)}/changes/file?path=${encodeURIComponent(path)}`
  const diff = useQuery({
    queryKey: ['code', 'changes', messageId, 'file', path],
    queryFn: async ({ signal }) => CodeRunDiffSchema.parse(await apiFetch(address, { signal })),
    retry: false,
  })
  return (
    <section className="code-diff" aria-label={`What was changed in ${written(path)}`}>
      <div className="code-diff-head">
        <h2>
          <span className="code-diff-path">{written(path)}</span>
          <span>{'\u00a0· changes'}</span>
        </h2>
        <button type="button" className="code-pill" onClick={onBack}>
          Back to editor
        </button>
      </div>
      {diff.data ? (
        <>
          {diff.data.why !== null && <p className="code-note">{diff.data.why}</p>}
          {(diff.data.why === null || /^@@ /m.test(diff.data.diff)) && (
            <DiffLines diff={diff.data.diff} />
          )}
        </>
      ) : diff.isError ? (
        <LoadProblem
          className="code-note"
          error={diff.error}
          what="these changes"
          onRetry={() => void diff.refetch()}
        />
      ) : (
        <p className="code-note" role="status">
          Loading…
        </p>
      )}
    </section>
  )
}
