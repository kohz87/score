import type { AgentSummary } from '@score/contract'
import { Link } from 'react-router'
import { AgentGlyph } from '../../components/AgentGlyph.tsx'
import { agentDisplayName, agentMood, agentStateLabel } from '../bold-agents.ts'
import { hasScreen } from '../direct/DirectHeader.tsx'
import { FilesAndResults } from './FilesResults.tsx'

/** The panel's Results tab: what the current job made, then the chat's agents and their screens. */
export function PanelResults({
  jobId,
  agentIds,
  agents,
  members,
  visible,
  onNavigate,
  onOpenRow,
}: {
  jobId: string | null
  /** The job's own agents, whose screens' frames refresh the files. */
  agentIds: readonly string[]
  agents: AgentSummary[]
  /** The chat's agents. */
  members: AgentSummary[]
  visible: boolean
  onNavigate: () => void
  /** A file row was pressed: the viewer opens over the conversation. */
  onOpenRow: () => void
}) {
  return (
    <div
      className="sidebody bold-chat-info"
      onClickCapture={(event) => {
        if (event.target instanceof Element && event.target.closest('[data-files-row]')) onOpenRow()
      }}
    >
      <FilesAndResults jobId={jobId} agents={agents} visible={visible} agentIds={agentIds} />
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
