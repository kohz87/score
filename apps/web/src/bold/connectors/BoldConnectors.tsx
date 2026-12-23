import type { AgentSummary } from '@score/contract'
import { useState } from 'react'
import { useSearchParams } from 'react-router'
import { useStreamQuery } from '../../data/query-client.ts'
import { agentsQuery } from '../../routes/chat/queries.ts'
import { useConnections } from '../../routes/settings/settings-queries.ts'
import { agentCan } from '../agent-page/engine-sections.ts'
import { ConnectorList } from './ConnectorList.tsx'
import { ConnectorPage } from './ConnectorPage.tsx'
import { useConnectors } from './connector-queries.ts'
import { HermesServerPage } from './HermesServerPage.tsx'
import './connectors.css'

/**
 * The apps agents use, in one grid: Score's own connectors (contract §24) and Hermes' tool servers (§10). One of them is
 * open with `?connector=` or `?hermes=`.
 */
export function BoldConnectors() {
  const listed = useStreamQuery(agentsQuery).data
  const agents: AgentSummary[] = listed ?? []
  const [params, setParams] = useSearchParams()
  const own = agents.filter((agent) => agentCan(agent, 'ownProviders'))
  const chosen = useConnectors().data?.find((server) => server.id === params.get('connector'))
  const hermes = useConnections().data?.toolServers.find(
    (server) => server.id === params.get('hermes'),
  )
  const onBack = () => setParams({})
  /** What had the focus went with the removed server, so the list's title takes it. */
  const [removed, setRemoved] = useState(false)
  return (
    <div className="page bold-settings-page bold-connectors" data-ui-page="connectors">
      {chosen ? (
        <ConnectorPage
          key={chosen.id}
          server={chosen}
          agents={listed ? own : null}
          onBack={onBack}
        />
      ) : hermes ? (
        <HermesServerPage
          key={hermes.id}
          server={hermes}
          agents={agents}
          onBack={onBack}
          onRemoved={() => {
            setRemoved(true)
            onBack()
          }}
        />
      ) : (
        <ConnectorList
          agents={agents}
          own={own}
          focusTitle={removed}
          onOpen={(id) => setParams({ connector: id })}
          onOpenHermes={(id) => {
            setRemoved(false)
            setParams({ hermes: id })
          }}
        />
      )}
    </div>
  )
}
