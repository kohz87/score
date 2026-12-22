import type { AgentDetail, AgentProfile } from '@score/contract'
import { agentCan } from './engine-sections.ts'
import { PlaceCard } from './PlaceCard.tsx'
import { NeverTile } from './SafetyTiles.tsx'

/** Safety of an agent on Score's own engine: where its commands run and what they reach, and its Never rules. */
export function ScoreSafetySection({
  agent,
  profile,
  initialOpen,
}: {
  agent: AgentDetail
  /** Undefined until it is read, or when it couldn't be. */
  profile: AgentProfile | undefined
  initialOpen?: string | undefined
}) {
  return (
    <section className="bold-agent-section" id="agent-safety" aria-labelledby="agent-safety-title">
      <h2 id="agent-safety-title">Safety</h2>
      {profile ? (
        <PlaceCard profile={profile} />
      ) : (
        <p className="bold-agent-gap">Where its commands run shows here once its profile loads.</p>
      )}
      {agentCan(agent, 'approvals') && (
        <div className="bold-agent-tiles bold-place-never">
          <NeverTile agent={agent} initialOpen={initialOpen === 'never'} />
        </div>
      )}
    </section>
  )
}
