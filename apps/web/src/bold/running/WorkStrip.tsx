import type { AgentSummary, RunningTurn } from '@score/contract'
import { useContext, useState } from 'react'
import { ApiError } from '../../data/api.ts'
import { stopReplies } from '../../routes/chat/stop-replies.ts'
import { requestPlace } from '../room/press-guard.ts'
import { ResultsPlaceContext } from '../work-status/work-place.ts'
import { useChatWork } from '../work-status/work-queries.ts'
import { StripSum } from '../work-status/StripSum.tsx'
import { forWords, turnNow } from './running-model.ts'
import { mayRun, useChatRunning, useServerNow, type Running } from './running-queries.ts'
import { RunningCount } from './RunningCount.tsx'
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
  return running && turn ? (
    <Strip key={turn.runId} turn={turn} running={running} jobId={jobId} />
  ) : null
}

function Strip({
  turn,
  running,
  jobId,
}: {
  turn: RunningTurn
  running: Running
  jobId: string | null
}) {
  const [stopping, setStopping] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const now = useServerNow(running, true)
  // What Results shows isn't said twice.
  const isCounted = useContext(ResultsPlaceContext) !== 'seen'
  const work = useChatWork(isCounted ? turn.roomId : null, jobId)
  return (
    <section className="goal-strip" data-protected="flex" aria-label="Work in progress">
      <div className="goal-strip-top">
        {turn.state === 'working' && <i className="goal-spin" />}
        <StripSum words={`Working for ${forWords(now - Date.parse(turn.startedAt))}`} work={work} />
        <span className="wst-press" ref={requestPlace(`stop-turn:${turn.runId}`)}>
          <button
            type="button"
            className="btn sm ghost"
            disabled={stopping}
            onClick={() => {
              setStopping(true)
              setError(null)
              stopReplies(turn.roomId, [turn.messageId]).catch((failed: unknown) => {
                setStopping(false)
                setError(
                  failed instanceof ApiError ? failed.message : 'Couldn’t stop it. Try again.',
                )
              })
            }}
          >
            {stopping ? 'Stopping…' : 'Stop'}
          </button>
        </span>
      </div>
      <div className="goal-strip-foot">
        <p className="goal-strip-line" role={error ? 'alert' : undefined}>
          {error ?? turnNow(turn, running.items)}
        </p>
        {isCounted && (
          <div className="run-toggles">
            <RunningCount items={running.items} />
          </div>
        )}
      </div>
    </section>
  )
}
