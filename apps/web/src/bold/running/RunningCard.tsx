import type { AgentSummary } from '@score/contract'
import { useState } from 'react'
import { CARD_ROWS } from './running-model.ts'
import { mayRun, useChatRunning, useRows, useServerNow } from './running-queries.ts'
import { askForList } from './running-window.ts'
import { RunningList } from './RunningList.tsx'
import '../goal/goal.css'
import './running.css'

interface Place {
  roomId: string | null
  jobId: string | null
  members: readonly AgentSummary[]
  /** Out of sight nothing is read. */
  visible: boolean
}

/** The first card of Results: what runs beside the work of this chat's agents. Nothing runs: no card. */
export function RunningCard({
  roomId,
  jobId,
  members,
  visible,
  sheet,
}: Place & {
  /** The panel lies over the chat, and over the strip. */
  sheet: boolean
}) {
  const running = useChatRunning(visible && mayRun(members) ? roomId : null, jobId)
  const rows = useRows(running)
  const now = useServerNow(running, rows.length > 0)
  const [all, setAll] = useState(false)
  if (rows.length === 0) return null
  const more = rows.length - CARD_ROWS + (running?.itemsLeft ?? 0)
  return (
    <section className="bold-panel-card run-card" aria-label="Running now">
      {/* Where the focus goes when the line it was on is gone. */}
      <h3 tabIndex={-1}>Running now</h3>
      <RunningList items={all ? rows : rows.slice(0, CARD_ROWS)} now={now} />
      {rows.length > CARD_ROWS && (
        <button
          type="button"
          className="link run-rest"
          onClick={() => {
            if (all || sheet || !askForList()) setAll(!all)
          }}
        >
          {all ? 'Show fewer' : `${more} more`}
        </button>
      )}
    </section>
  )
}

/** In Activity: what ran beside the work and is over, the newest first. */
export function RunningOver({ roomId, jobId, members, visible }: Place) {
  const running = useChatRunning(visible && mayRun(members) ? roomId : null, jobId, true)
  if (!running?.over.length) return null
  return (
    <section className="bold-panel-card run-card" aria-label="Ran in the background">
      <h3>Ran in the background</h3>
      <RunningList items={running.over} now={0} />
    </section>
  )
}
