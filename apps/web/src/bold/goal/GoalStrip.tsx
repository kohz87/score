import type { AgentSummary, GoalView } from '@score/contract'
import { useEffect, useId, useRef, useState } from 'react'
import { GoalLines, LineMark } from './GoalLines.tsx'
import { GoalTree } from './GoalTree.tsx'
import { Chevron } from './goal-parts.tsx'
import { useGoalWork, useRunWork } from './goal-work-queries.ts'
import { countWords, firstLine, lineNow, roundWords } from './goal-words.ts'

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
}: {
  goal: GoalView
  agents: readonly AgentSummary[]
  /** Its card is open for a change. */
  changing: boolean
  onChange: () => void
  onStop: () => Promise<string | null>
}) {
  const id = useId()
  const [open, setOpen] = useState<'tree' | 'lines' | null>(null)
  const [stopping, setStopping] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const root = useRef<HTMLElement>(null)
  const { parts, lines } = goal
  const work = useGoalWork(goal.id)
  const run = useRunWork(work?.now?.kind === 'agent' ? work.now.runId : null)
  useEffect(() => {
    if (open === null) return
    const outside = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(null)
    }
    document.addEventListener('pointerdown', outside)
    return () => document.removeEventListener('pointerdown', outside)
  }, [open])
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
        if (event.key !== 'Escape' || open === null) return
        event.stopPropagation()
        event.currentTarget.querySelector<HTMLElement>('[aria-controls]')?.focus()
        setOpen(null)
      }}
    >
      {open && (
        <div
          className="goal-over"
          id={`${id}-over`}
          role="region"
          aria-label={open === 'tree' ? 'Who does what' : 'Done when'}
          tabIndex={-1}
        >
          <h3>{open === 'tree' ? `Round ${goal.round}` : 'Done when'}</h3>
          {open === 'tree' ? (
            <GoalTree parts={parts} agents={agents} paused={false} />
          ) : (
            <GoalLines lines={lines} />
          )}
        </div>
      )}
      <div className="goal-strip-top">
        {parts.length > 0 ? (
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
      </div>
      <p className="goal-strip-line goal-wide">{firstLine(goal.orders.text)}</p>
      <p className="goal-strip-line goal-ink2" role={error ? 'alert' : undefined}>
        {error ?? lineNow(parts, work, run)}
      </p>
      {(lines.length > 0 || goal.changed) && (
        <div className="goal-strip-foot">
          {lines.length > 0 && (
            <button type="button" className="goal-count" {...toggle('lines')}>
              {met} of {lines.length} met
              <span className="goal-marks">
                {lines.map((line) => (
                  <LineMark key={line.id} state={line.state} />
                ))}
              </span>
              <Chevron />
            </button>
          )}
          {goal.changed && (
            <span className="goal-quiet">Your change holds from round {goal.round + 1}</span>
          )}
        </div>
      )}
    </section>
  )
}
