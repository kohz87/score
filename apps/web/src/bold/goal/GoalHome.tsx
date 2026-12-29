import {
  CodeAskSchema,
  GoalMergeSeenSchema,
  type CodeAsk,
  type GoalMergeSeen,
  type GoalWork,
} from '@score/contract'
import { useQueryClient } from '@tanstack/react-query'
import { useState, type ReactNode } from 'react'
import { ApiError, apiFetch } from '../../data/api.ts'
import { closedWords } from '../code/ask-model.ts'
import { AskDialog } from '../code/AskDialog.tsx'
import { putAsk, useAsks } from '../code/asks-queries.ts'
import { requestPlace } from '../room/press-guard.ts'
import { useGoalRemote } from './goal-work-queries.ts'

/** The way of the work to the person (decision 243): into the branch their folder is on, and to the remote. Never by itself. */
export function GoalHome({
  goalId,
  copy: { branch, mergedInto },
}: {
  goalId: string
  copy: NonNullable<GoalWork['copy']>
}) {
  const client = useQueryClient()
  const [seen, setSeen] = useState<GoalMergeSeen | null>(null)
  /** Merged by this window; the goal's own word follows. */
  const [merged, setMerged] = useState<string | null>(null)
  const [askId, setAskId] = useState<string | null>(null)
  const [busy, setBusy] = useState<'look' | 'merge' | 'push' | null>(null)
  const [problem, setProblem] = useState<{ of: 'merge' | 'push'; words: string } | null>(null)
  const into = mergedInto ?? merged
  const hasRemote = useGoalRemote(goalId)
  const at = (what: string) => `goals/${encodeURIComponent(goalId)}/${what}`
  async function act(what: 'look' | 'merge' | 'push', work: () => Promise<void>) {
    if (busy) return
    setBusy(what)
    setProblem(null)
    try {
      await work()
    } catch (error) {
      setSeen(null)
      setProblem({
        of: what === 'push' ? 'push' : 'merge',
        words:
          error instanceof ApiError
            ? error.message
            : 'Score didn’t hear back. Look at the project before you try again.',
      })
    }
    setBusy(null)
  }
  const look = () =>
    act('look', async () => setSeen(GoalMergeSeenSchema.parse(await apiFetch(at('merge')))))
  const merge = (what: GoalMergeSeen) =>
    act('merge', async () => {
      await apiFetch(at('merge'), { method: 'POST', body: JSON.stringify(what) })
      setMerged(what.into)
      setSeen(null)
    })
  const push = () =>
    act('push', async () => {
      const ask = CodeAskSchema.parse(await apiFetch(at('push'), { method: 'POST', body: '{}' }))
      await putAsk(client, ask)
      setAskId(ask.id)
    })
  return (
    <div className="goal-folds">
      <Row
        label="Merge"
        // The question comes where the button that asked for it was.
        place={`goal-merge${seen ? '-now' : ''}:${goalId}`}
        problem={problem?.of === 'merge' ? problem.words : null}
        words={
          into ? (
            <span role="status">Merged into {into}. The branch stays.</span>
          ) : seen ? (
            `Merge ${branch} into ${seen.into}?`
          ) : (
            <>
              The branch <span className="goal-mono">{branch}</span> into your project.
            </>
          )
        }
      >
        {!into && !seen && (
          <button
            type="button"
            className="btn sm"
            disabled={busy !== null}
            onClick={() => void look()}
          >
            {busy === 'look' ? 'Looking…' : 'Merge…'}
          </button>
        )}
        {!into && seen && (
          <>
            <button
              type="button"
              className="btn ghost sm"
              disabled={busy !== null}
              onClick={() => setSeen(null)}
            >
              Not now
            </button>
            <button
              type="button"
              className="btn sm"
              disabled={busy !== null}
              onClick={() => void merge(seen)}
            >
              {busy === 'merge' ? 'Merging…' : 'Merge'}
            </button>
          </>
        )}
      </Row>
      {hasRemote && (
        <Row
          label="Push"
          place={`goal-push:${goalId}`}
          problem={problem?.of === 'push' ? problem.words : null}
          words={
            <>
              The branch <span className="goal-mono">{into ?? branch}</span> to its remote.
              {askId !== null && <PushAsk id={askId} />}
            </>
          }
        >
          <button
            type="button"
            className="btn sm"
            disabled={busy !== null}
            onClick={() => void push()}
          >
            {busy === 'push' ? 'Looking…' : 'Push…'}
          </button>
        </Row>
      )}
    </div>
  )
}

function Row({
  label,
  words,
  problem,
  place,
  children,
}: {
  label: string
  /** For the press guard. */
  place: string
  words: ReactNode
  problem: string | null
  children: ReactNode
}) {
  return (
    <div className="goal-home" role="group" aria-label={label}>
      <div>
        <b>{label}</b>
        <p className="goal-quiet">{words}</p>
        {problem !== null && (
          <p className="goal-error" role="alert">
            {problem}
          </p>
        )}
      </div>
      <div className="goal-home-acts" ref={requestPlace(place)}>
        {children}
      </div>
    </div>
  )
}

/** The question every push of Code asks; afterwards how it ended. */
function PushAsk({ id }: { id: string }) {
  const [open, setOpen] = useState(true)
  const ask: CodeAsk | undefined = useAsks().data?.asks.find((one) => one.id === id)
  if (!ask) return null
  if (open) return <AskDialog ask={ask} folderName={undefined} onClose={() => setOpen(false)} />
  return <span role="status"> {closedWords(ask) ?? 'It waits for you under the bell.'}</span>
}
