import type { NeedsYou, OrchestrationSummary, WorkflowNeedsYou } from '@score/contract'
import { Arrival } from '../../motion/Arrival.tsx'
import { UnknownCard } from './fence-decision-cards.tsx'
import { needsYouText, pauseReasonText } from './orch-model.ts'
import type { DecisionActions, LiveRun } from './orchestration-queries.ts'
import { RunControls } from './run-controls.tsx'

type Asking = Pick<OrchestrationSummary, 'status' | 'revision' | 'pauseReason'>

/** An error of Score's own keeps the run from going on. Score goes on trying, so there is only to wait or to stop it. */
export function StuckCard({
  run,
  actions,
}: {
  run: Asking
  actions: Pick<DecisionActions, 'pause' | 'resume' | 'stop'>
}) {
  return (
    <Arrival
      arrivalId="stuck"
      data-protected="block"
      className="orch-decision"
      aria-label="Stuck on an error"
    >
      <h3>{needsYouText({ kind: 'stuck', since: '' })}</h3>
      <p>
        This run doesn’t go on because of it, and your other runs do. Nothing is lost, and Score
        keeps trying. Wait, or stop the run.
      </p>
      <RunControls run={run} actions={actions} />
    </Arrival>
  )
}

/** What waits for the person of a run that can't be read: its two ways on or, while it stops, what may still be running. */
export function UnreadableCard({
  run,
  item,
  actions,
}: {
  run: Asking
  item: NeedsYou | WorkflowNeedsYou
  actions: Pick<DecisionActions, 'pause' | 'resume' | 'stop' | 'abandon' | 'waiver'>
}) {
  if (item.kind === 'stuck') return <StuckCard run={run} actions={actions} />
  if (item.kind === 'unknown') {
    const attempt = { stepId: null, unknownReason: null, stopRequestedAt: null }
    const { attemptId } = item
    return (
      <UnknownCard
        run={{ revision: run.revision, attempts: [{ ...attempt, id: attemptId }] }}
        attemptId={attemptId}
        label="a step"
        actions={actions}
      />
    )
  }
  return (
    <Arrival arrivalId="unreadable" data-protected="block" className="orch-decision">
      <h3>{pauseReasonText('unreadable')}</h3>
      <p>
        Something Score stored of it is damaged. What it did and what it asked you are kept, and
        your other runs go on. Try again, or stop it.
      </p>
      <RunControls run={run} actions={actions} />
    </Arrival>
  )
}

/** Where a run would be shown whole. */
export function RunNotShown({
  run,
  what = 'run',
}: {
  run: Pick<LiveRun<unknown, unknown>, 'unreadable' | 'refetch'>
  what?: 'run' | 'job'
}) {
  if (run.unreadable) return <p role="status">Score can’t read this {what}.</p>
  return (
    <p role="alert" className="orch-error">
      Couldn’t load this {what}.{' '}
      <button type="button" onClick={() => void run.refetch()}>
        Try again
      </button>
    </p>
  )
}
