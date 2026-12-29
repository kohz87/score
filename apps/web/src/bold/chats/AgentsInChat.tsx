import type { AgentSummary } from '@score/contract'
import { Link } from 'react-router'
import { AgentGlyph } from '../../components/AgentGlyph.tsx'
import { agentDisplayName, agentMood, agentStateLabel } from '../bold-agents.ts'
import { hasScreen } from '../direct/DirectHeader.tsx'

/** The agents of a chat in the panel's Results tab, and their screens. */
export function AgentsInChat({
  members,
  onNavigate,
}: {
  /** `state`: what it does for the chat's goal, instead of its own state. */
  members: { agent: AgentSummary; state?: string | null }[]
  onNavigate: () => void
}) {
  if (members.length === 0) return null
  return (
    <section className="bold-panel-card" aria-labelledby="bold-panel-agents-title">
      <h3 id="bold-panel-agents-title">Agents in this chat</h3>
      <ul className="bold-panel-agents">
        {members.map(({ agent, state }) => (
          <li key={agent.id}>
            <AgentGlyph agent={agent} size="sm" bare decorative mood={agentMood(agent)} />
            <span className="bold-panel-agent-name">{agentDisplayName(agent)}</span>
            <span className="bold-panel-agent-state">{state ?? agentStateLabel(agent)}</span>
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
  )
}
