import type { AgentSummary, Message } from '@score/contract'
import { memo, useMemo, type ReactNode } from 'react'
import { AgentGlyph } from '../../components/AgentGlyph.tsx'
import { nameIn } from '../../routes/chat/hand-off-words.ts'
import { activityRows, type ActivityRow } from './step-activity.ts'

export type ActivityTabProps = {
  messages: readonly Message[]
  agents: AgentSummary[]
  /** Older messages are not loaded; their steps show once the person scrolls up to them. */
  older: boolean
  /** The chat's permission requests, under its steps. */
  children?: ReactNode
}

const STATUS_WORD: Record<ActivityRow['status'], string> = {
  running: 'Running',
  ok: 'Done',
  error: 'Failed',
}

/** One step. Its props are plain values, so a streamed word redraws only the steps it changed. */
const Step = memo(function Step({
  agent,
  verb,
  target,
  status,
}: Omit<ActivityRow, 'key' | 'agentId'> & { agent: AgentSummary | undefined }) {
  return (
    <li className={`bold-activity-row is-${status}`}>
      {agent && <AgentGlyph agent={agent} size="xs" />}
      <span className="bold-activity-verb">{verb}</span>
      <span className="bold-activity-target">{target}</span>
      <span className="bold-activity-mark" aria-hidden="true" />
      <span className="bold-sr-only">{STATUS_WORD[status]}</span>
    </li>
  )
})

/** Activity: every tool step of the chat so far, one line each, with the agent that took it. */
export function ActivityTab({ messages, agents, older, children }: ActivityTabProps) {
  const rows = useMemo(() => activityRows(messages, nameIn(agents)), [agents, messages])
  return (
    <div className="sidebody bold-activity">
      <section className="bold-panel-card" aria-label="Activity">
        <h3>Every step in this chat</h3>
        {rows.length === 0 ? (
          <p className="bold-activity-empty">No steps yet.</p>
        ) : (
          <ol className="bold-activity-list">
            {rows.map(({ key, agentId, ...step }) => (
              <Step key={key} {...step} agent={agents.find((agent) => agent.id === agentId)} />
            ))}
          </ol>
        )}
        {older && (
          <p className="bold-activity-older">
            Steps of earlier messages show once you scroll up to them.
          </p>
        )}
      </section>
      {children}
    </div>
  )
}
