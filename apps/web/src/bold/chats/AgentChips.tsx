import type { AgentSummary } from '@score/contract'
import { Link } from 'react-router'
import { AgentGlyph } from '../../components/AgentGlyph.tsx'
import { agentDisplayName, agentMood, agentNameColor, agentStateLabel } from '../bold-agents.ts'

/** The agents in a chat, one chip each, linking to the agent's page. Members that are not known agents are skipped. */
export function AgentChips({
  agents,
  memberIds,
}: {
  agents: AgentSummary[]
  memberIds: readonly string[]
}) {
  const byId = new Map(agents.map((agent) => [agent.id, agent]))
  const members = memberIds.flatMap((id) => {
    const agent = byId.get(id)
    return agent ? [agent] : []
  })
  return (
    <div className="bold-room-chips" role="group" aria-label="Agents in this chat">
      {members.map((agent) => (
        <Link
          key={agent.id}
          to={`/b/agents/${encodeURIComponent(agent.id)}`}
          className="bold-room-chip"
          style={agent.status === 'working' ? { borderColor: agentNameColor(agent) } : undefined}
        >
          <AgentGlyph agent={agent} size="xs" bare decorative mood={agentMood(agent)} />
          <span>{agentDisplayName(agent)}</span>
          <span className="bold-room-chip-state">{agentStateLabel(agent)}</span>
        </Link>
      ))}
    </div>
  )
}
