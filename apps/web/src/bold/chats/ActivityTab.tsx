import type { AgentSummary, Message } from '@score/contract'
import { useMemo } from 'react'
import { AgentGlyph } from '../../components/AgentGlyph.tsx'
import { activityRows, type ActivityRow } from './step-activity.ts'

export type ActivityTabProps = {
  messages: readonly Message[]
  agents: AgentSummary[]
  /** Older messages are not loaded; their steps show once the person scrolls up to them. */
  older: boolean
}

const STATUS_WORD: Record<ActivityRow['status'], string> = {
  running: 'Running',
  ok: 'Done',
  error: 'Failed',
}

/** Activity: every tool step of the chat so far, one line each, with the agent that took it. */
export function ActivityTab({ messages, agents, older }: ActivityTabProps) {
  const rows = useMemo(() => activityRows(messages), [messages])
  return (
    <div className="sidebody bold-activity">
      <section className="bold-panel-card" aria-label="Activity">
        <h3 className="bold-activity-title">Every step in this chat</h3>
        {rows.length === 0 ? (
          <p className="bold-activity-empty">No steps yet.</p>
        ) : (
          <ol className="bold-activity-list">
            {rows.map((row) => {
              const agent = agents.find((candidate) => candidate.id === row.agentId)
              return (
                <li key={row.key} className={`bold-activity-row is-${row.status}`}>
                  {agent && <AgentGlyph agent={agent} size="xs" />}
                  <span className="bold-activity-verb">{row.verb}</span>
                  <span className="bold-activity-target">{row.target}</span>
                  <span className="bold-activity-mark" aria-hidden="true" />
                  <span className="bold-sr-only">{STATUS_WORD[row.status]}</span>
                </li>
              )
            })}
          </ol>
        )}
        {older && (
          <p className="bold-activity-older">
            Steps of earlier messages show once you scroll up to them.
          </p>
        )}
      </section>
    </div>
  )
}
