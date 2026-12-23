import type { AgentDetail } from '@score/contract'
import { AgentFiles } from '../../routes/team/AgentFiles.tsx'

/** Profile (v2 prototype): the agent's two texts, Persona and Instructions, one under the other. */
export function PersonalitySection({ agent }: { agent: AgentDetail }) {
  return (
    <section
      className="bold-agent-section"
      id="agent-personality"
      aria-labelledby="team-files-heading"
    >
      <AgentFiles agent={agent} />
    </section>
  )
}
