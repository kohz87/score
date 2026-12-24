import type { AgentSummary } from '@score/contract'
import { useWithoutHermes } from '../routes/settings/settings-queries.ts'
import { ModelListSection } from '../routes/settings/ModelListSection.tsx'
import { ChannelsCard } from './connections/ChannelsCard.tsx'
import { HermesCard } from './connections/HermesCard.tsx'
import { HermesLeft } from './move-from-hermes/HermesLeft.tsx'
import { ModelProvidersCard } from './connections/ModelProvidersCard.tsx'
import { PhoneCard } from './connections/PhoneCard.tsx'
import { EndpointsCard } from './providers/EndpointsCard.tsx'
import { EnginesCard } from './providers/EnginesCard.tsx'
import { PricesCard } from './providers/PricesCard.tsx'
import { TelegramCard } from './telegram/TelegramCard.tsx'
import { WebSearchCard } from './providers/WebSearchCard.tsx'

/** PLAN 11.9a: Settings › Connections, rebuilt from the prototype's sConn() and board 15. */
export function BoldConnections({
  agents,
  agentsLoading = false,
}: {
  agents: AgentSummary[]
  agentsLoading?: boolean
}) {
  const withoutHermes = useWithoutHermes()
  return (
    <div className="bold-connections">
      <h2 id="settings-connections">Connections</h2>
      <EnginesCard />
      <EndpointsCard agents={agents} />
      <WebSearchCard />
      <PricesCard />
      <PhoneCard />
      <TelegramCard />
      {!withoutHermes && (
        <>
          <h3 className="setgroup">For Hermes agents</h3>
          <HermesLeft />
          <HermesCard agents={agents} loading={agentsLoading} />
          <ModelProvidersCard agents={agents} />
          <ModelListSection agents={agents} />
          <ChannelsCard />
        </>
      )}
    </div>
  )
}
