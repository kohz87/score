import type { AgentSummary } from '@score/contract'
import { useFocusKept } from '../running/running-focus.ts'
import { useRows, useServerNow } from '../running/running-queries.ts'
import { useChatWork } from './work-queries.ts'
import { cardOf, countWords, isSeveral, noteOf, partsOf, smallOf, TICK_NOTE, type Asked } from './work-model.ts' // prettier-ignore
import { showSteps } from './work-place.ts'
import { nameIn, runsIn, WorkSection } from './WorkRows.tsx'
import '../goal/goal.css'
import '../running/running.css'
import '../room/bold-request-queue.css'
import './work-status.css'

/**
 * The first card of Results (decision 260): the steps that the agents of this chat keep, and what runs beside them. Its height is the same
 * for every list. No list and nothing that runs: no card.
 */
export function StatusCard({
  roomId,
  jobId,
  agents,
  onAnswer,
}: {
  /** Null: out of sight, and then nothing is read. */
  roomId: string | null
  jobId: string | null
  agents: readonly AgentSummary[]
  onAnswer: (asked: Asked) => void
}) {
  const work = useChatWork(roomId, jobId)
  const runs = useRows(work?.running ?? null)
  const now = useServerNow(work, work !== null)
  const several = work ? isSeveral(work, runs) : false
  const parts = work && roomId ? partsOf(work, runs, roomId) : null
  const small = parts && work?.total === 0 ? smallOf(parts, work.running.itemsLeft) : null
  const sections = small?.sections ?? (parts ? cardOf(parts, several) : [])
  const kept = useFocusKept(runsIn(sections))
  if (!work || (!work.show && runs.length === 0) || sections.length === 0) return null
  const note = noteOf(work, nameIn(agents))
  return (
    <section
      className={`bold-panel-card wst-card${several ? ' is-several' : ''}`}
      aria-label="Work status"
    >
      <div className="wst-head">
        {/* Where the focus goes when the line it was on is gone. */}
        <h3 tabIndex={-1}>Work status</h3>
        {!small && (
          <span className="goal-quiet" title={TICK_NOTE}>
            {countWords(work)}
          </span>
        )}
      </div>
      <div className={small ? 'wst-small' : 'wst-body'} data-runs {...kept}>
        {sections.map((section) => (
          <WorkSection
            key={section.name}
            section={section}
            {...{ agents, several, now, onAnswer }}
          />
        ))}
      </div>
      {(!small || small.more > 0) && (
        <div className="wst-foot">
          <button type="button" className="link" onClick={() => showSteps(true)}>
            {small
              ? `${small.more} more`
              : `All ${work.total} ${work.total === 1 ? 'step' : 'steps'}`}
          </button>
          {!small && (
            <span className="goal-quiet" title={note}>
              {note}
            </span>
          )}
        </div>
      )}
    </section>
  )
}
