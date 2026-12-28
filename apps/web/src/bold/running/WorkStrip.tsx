import type { AgentSummary, RunningTurn } from '@score/contract'
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { ApiError } from '../../data/api.ts'
import { stopReplies } from '../../routes/chat/stop-replies.ts'
import { Chevron } from '../goal/goal-parts.tsx'
import { forWords, stepsWords, turnNow } from './running-model.ts'
import { mayRun, useChatRunning, useRows, useServerNow } from './running-queries.ts'
import type { Running } from './running-queries.ts'
import { useListAsked } from './running-window.ts'
import { RunningCount, RunningOverChat } from './RunningCount.tsx'
import '../goal/goal.css'
import './running.css'

/** Above the message box while an agent works long on what the person wrote. A goal has a strip of its own. */
export function WorkStrip({
  roomId,
  jobId,
  agent,
}: {
  roomId: string
  jobId: string | null
  agent: AgentSummary
}) {
  const running = useChatRunning(mayRun([agent]) ? roomId : null, jobId)
  const turn = running?.turns.find((one) => one.roomId === roomId)
  return running && turn ? <Strip key={turn.runId} turn={turn} running={running} /> : null
}

function Strip({ turn, running }: { turn: RunningTurn; running: Running }) {
  const id = useId()
  const root = useRef<HTMLElement>(null)
  const [open, setOpen] = useState<'steps' | 'running' | null>(null)
  const [stopping, setStopping] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const rows = useRows(running)
  const now = useServerNow(running, true)
  useListAsked(useCallback(() => setOpen('running'), []))
  useEffect(() => {
    if (open === null) return
    const outside = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(null)
    }
    document.addEventListener('pointerdown', outside)
    return () => document.removeEventListener('pointerdown', outside)
  }, [open])
  const toggle = (what: 'steps' | 'running') => ({
    'aria-expanded': open === what,
    'aria-controls': open === what ? `${id}-over` : undefined,
    onClick: () => setOpen(open === what ? null : what),
  })
  const title = open === 'steps' ? 'Steps' : 'Running now'
  const time = `Working for ${forWords(now - Date.parse(turn.startedAt))}`
  return (
    <section
      ref={root}
      className="goal-strip"
      data-protected="flex"
      aria-label="Work in progress"
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || open === null) return
        event.stopPropagation()
        event.currentTarget.querySelector<HTMLElement>('[aria-controls]')?.focus()
        setOpen(null)
      }}
    >
      {open && (
        <div className="goal-over" id={`${id}-over`} role="region" aria-label={title} tabIndex={-1}>
          <h3>{title}</h3>
          {open === 'steps' ? (
            <ol className="run-steps">
              {turn.steps.map((step) => (
                <li key={step.id} className={`is-${step.state}`}>
                  <span aria-hidden="true">
                    {step.state === 'done' ? '✓' : step.state === 'doing' ? '●' : '○'}
                  </span>
                  {step.text}
                </li>
              ))}
            </ol>
          ) : (
            <RunningOverChat running={running} rows={rows} />
          )}
        </div>
      )}
      <div className="goal-strip-top">
        {turn.state === 'working' && <i className="goal-spin" />}
        {turn.steps.length > 0 ? (
          <button type="button" className="goal-sum" {...toggle('steps')}>
            <b>{time}</b>
            <span className="run-sum">
              {stepsWords(turn)}
              <Chevron />
            </span>
          </button>
        ) : (
          <b className="goal-sum">{time}</b>
        )}
        <button
          type="button"
          className="btn sm ghost"
          disabled={stopping}
          onClick={() => {
            setStopping(true)
            setError(null)
            stopReplies(turn.roomId, [turn.messageId]).catch((failed: unknown) => {
              setStopping(false)
              setError(failed instanceof ApiError ? failed.message : 'Couldn’t stop it. Try again.')
            })
          }}
        >
          {stopping ? 'Stopping…' : 'Stop'}
        </button>
      </div>
      <div className="goal-strip-foot">
        <p className="goal-strip-line" role={error ? 'alert' : undefined}>
          {error ?? turnNow(turn, running.items)}
        </p>
        <div className="run-toggles">
          <RunningCount items={running.items} {...toggle('running')} />
        </div>
      </div>
    </section>
  )
}
