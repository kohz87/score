import type { AgentSummary } from '@score/contract'
import type { ReactNode } from 'react'
import { Link } from 'react-router'
import { AgentGlyph } from '../../components/AgentGlyph.tsx'
import { agentDisplayName, agentMood, agentStateLabel } from '../bold-agents.ts'
import { hasScreen } from '../direct/DirectHeader.tsx'
import type { ChatResultsRead } from './chat-results-queries.ts'
import { FilesAndResults } from './FilesResults.tsx'

/** The panel's Results tab: what the chat made, then its agents and their screens. */
export function PanelResults({
  running,
  goal,
  jobId,
  chat,
  agentIds,
  agents,
  members,
  visible,
  onNavigate,
  onFiles,
}: {
  /** What runs beside the work of its agents. */
  running?: ReactNode
  /** The goal of this chat. */
  goal?: ReactNode
  jobId: string | null
  chat: ChatResultsRead
  /** The job's own agents, whose screens' frames refresh the files. */
  agentIds: readonly string[]
  agents: AgentSummary[]
  /** The chat's agents. */
  members: AgentSummary[]
  visible: boolean
  onNavigate: () => void
  onFiles: () => void
}) {
  return (
    <div className="sidebody">
      {running}
      {goal}
      <FilesAndResults
        jobId={jobId}
        chat={chat}
        agents={agents}
        visible={visible}
        agentIds={agentIds}
        onFiles={onFiles}
      />
      {members.length > 0 && (
        <section className="bold-panel-card" aria-labelledby="bold-panel-agents-title">
          <h3 id="bold-panel-agents-title">Agents in this chat</h3>
          <ul className="bold-panel-agents">
            {members.map((agent) => (
              <li key={agent.id}>
                <AgentGlyph agent={agent} size="sm" bare decorative mood={agentMood(agent)} />
                <span className="bold-panel-agent-name">{agentDisplayName(agent)}</span>
                <span className="bold-panel-agent-state">{agentStateLabel(agent)}</span>
                {hasScreen(agent) && (
                  <Link
                    className="btn sm"
                    to={`/b/screen/${encodeURIComponent(agent.id)}`}
                    aria-label={`Watch ${agentDisplayName(agent)}’s screen`}
                    onClick={onNavigate}
                  >
                    Watch
                  </Link>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  )
}
