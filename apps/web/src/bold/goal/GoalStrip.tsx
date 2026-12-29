import type { AgentSummary, GoalView } from '@score/contract'
import { useContext, useEffect, useId, useRef, useState } from 'react'
import { requestPlace } from '../room/press-guard.ts'
import { useChatRunning } from '../running/running-queries.ts'
import { RunningCount } from '../running/RunningCount.tsx'
import { ResultsPlaceContext } from '../work-status/work-place.ts'
import { useChatWork } from '../work-status/work-queries.ts'
import { StripSum } from '../work-status/StripSum.tsx'
import '../running/running.css'
import { GoalLines } from './GoalLines.tsx'
import { GoalTree } from './GoalTree.tsx'
import { SecondGoal } from './SecondGoal.tsx'
import { GoalUse } from './GoalUse.tsx'
import { GoalWaits, useAsk } from './GoalWaits.tsx'
import { Chevron } from './goal-parts.tsx'
import { useGoalWork, useRunWork } from './goal-work-queries.ts'
import { countWords, lineNow, partsWaiting, roundWords } from './goal-words.ts'

/**
 * The goal at work, above the message box. It keeps its size: who does what and the lines of "Done when" open over the
 * chat, so that nothing on the page moves.
 */
export function GoalStrip({
  goal,
  agents,
  changing,
  onChange,
  onStop,
  second = null,
}: {
  goal: GoalView
  agents: readonly AgentSummary[]
  /** Its card is open for a change. */
  changing: boolean
  onChange: () => void
  onStop: () => Promise<string | null>
  /** The person wrote another /goal in this chat (decision 257). */
  second?: { onShow: () => void; onClose: () => void } | null
}) {
  const id = useId()
  const [open, setOpen] = useState<'tree' | 'lines' | null>(null)
  const [stopping, setStopping] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const root = useRef<HTMLElement>(null)
  const { lines } = goal
  const work = useGoalWork(goal.id)
  const now = work?.now?.kind === 'agent' ? work.now : null
  const run = useRunWork(now?.runId ?? null)
  const asks = useAsk(work)
  const waitsFor = asks ? 'your yes' : run?.state === 'asking' ? 'your answer' : null
  const parts = now && waitsFor ? partsWaiting(goal.parts, now.agentId, waitsFor) : goal.parts
  // The steps and what runs beside them stand in Results; here only where Results can't be seen, so nothing is said twice.
  const isCounted = useContext(ResultsPlaceContext) !== 'seen'
  const running = useChatRunning(isCounted ? goal.roomId : null, goal.jobId)
  const steps = useChatWork(isCounted ? goal.roomId : null, goal.jobId)
  const hasSteps = steps !== null && steps.total > 0
  useEffect(() => {
    if (open === null) return
    const outside = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(null)
    }
    document.addEventListener('pointerdown', outside)
    return () => document.removeEventListener('pointerdown', outside)
  }, [open])
  const title = open === 'tree' ? 'Who does what' : 'Done when'
  const toggle = (what: 'tree' | 'lines') => ({
    'aria-expanded': open === what,
    'aria-controls': open === what ? `${id}-over` : undefined,
    onClick: () => setOpen(open === what ? null : what),
  })
  const met = lines.filter(({ state }) => state === 'met').length
  return (
    <section
      ref={root}
      className="goal-strip"
      data-protected="flex"
      aria-label="Goal at work"
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || (open === null && !second)) return
        event.stopPropagation()
        if (second) return second.onClose()
        event.currentTarget.querySelector<HTMLElement>('[aria-controls]')?.focus()
        setOpen(null)
      }}
    >
      {second && <SecondGoal goal={goal} {...second} />}
      {open && !second && (
        <div className="goal-over" id={`${id}-over`} role="region" aria-label={title} tabIndex={-1}>
          <h3>{open === 'tree' ? `Round ${goal.round}` : title}</h3>
          {open === 'tree' ? (
            <>
              <GoalTree parts={parts} agents={agents} on={goal} paused={false} />
              <GoalUse use={work?.use ?? null} />
            </>
          ) : (
            <GoalLines lines={lines} />
          )}
        </div>
      )}
      <div className="goal-strip-top">
        {hasSteps ? (
          <StripSum words={roundWords(goal)} work={steps} />
        ) : parts.length > 0 ? (
          <button type="button" className="goal-sum" {...toggle('tree')}>
            <b>{roundWords(goal)}</b>
            <span>{countWords(parts)}</span>
            <Chevron />
          </button>
        ) : (
          <b className="goal-sum">{roundWords(goal)}</b>
        )}
        <button type="button" className="btn sm ghost" aria-expanded={changing} onClick={onChange}>
          Change
        </button>
        <span className="wst-press" ref={requestPlace(`stop-goal:${goal.id}`)}>
          <button
            type="button"
            className="btn sm ghost"
            disabled={stopping}
            onClick={() => {
              setStopping(true)
              void onStop().then((failed) => {
                setStopping(false)
                setError(failed)
              })
            }}
          >
            Stop
          </button>
        </span>
      </div>
      <div className="goal-strip-foot">
        {/* One line for all three, so that the strip keeps its size. */}
        <p className="goal-strip-line" role={error ? 'alert' : undefined}>
          {error ?? (
            <GoalWaits work={work} roomId={goal.roomId}>
              {goal.changed
                ? `Your change holds from round ${goal.round + 1}`
                : lineNow(parts, work, run)}
            </GoalWaits>
          )}
        </p>
        <div className="run-toggles">
          {lines.length > 0 && (
            <button type="button" className="goal-count" {...toggle('lines')}>
              {met} of {lines.length} met
              <Chevron />
            </button>
          )}
          {isCounted && <RunningCount items={running?.items ?? []} />}
        </div>
      </div>
    </section>
  )
}
