import type { AgentSummary } from '@score/contract'
import { useState } from 'react'
import { AgentGlyph } from '../../components/AgentGlyph.tsx'
import { focusSoon } from '../RemoveConfirm.tsx'
import { toolsLine } from './connector-model.ts'
import { useConnectors, useKeepConnector } from './connector-queries.ts'
import { ConnectorForm } from './ConnectorForm.tsx'

/** The connectors of agents on Score's own engine (prototype V.connectors): a card each, and "Add your own". */
export function ScoreConnectors({
  agents,
  onOpen,
}: {
  agents: AgentSummary[]
  onOpen: (id: string) => void
}) {
  const servers = useConnectors()
  const keep = useKeepConnector()
  const [adding, setAdding] = useState(false)
  const add = !adding && (
    <button type="button" className="btn" id="connector-add" onClick={() => setAdding(true)}>
      Add your own
    </button>
  )
  return (
    <section className="bold-score-connectors" aria-labelledby="score-connectors-title">
      <div className="bold-connector-head">
        <h2 id="score-connectors-title">For agents on Score’s own engine</h2>
        {add}
      </div>
      <p className="muted">
        Every tool asks you first until you say otherwise, also one that only reads.
      </p>
      {adding && (
        <ConnectorForm
          onDone={(server) => {
            keep(server)
            setAdding(false)
            onOpen(server.id)
          }}
          onClose={() => {
            setAdding(false)
            focusSoon('connector-add')
          }}
        />
      )}
      {servers.isPending && <p role="status">Loading connectors…</p>}
      {servers.isError && (
        <p role="alert">
          Couldn’t load these connectors. Check that the Score server is running.{' '}
          <button type="button" className="link" onClick={() => void servers.refetch()}>
            Try again
          </button>
        </p>
      )}
      {servers.data?.length === 0 && !adding && (
        <p className="card muted">None yet. Add one by its address.</p>
      )}
      {(servers.data?.length ?? 0) > 0 && (
        <div className="bold-connector-grid">
          {servers.data!.map((server) => {
            const users = agents.filter((agent) => server.agentIds.includes(agent.id))
            return (
              <button
                key={server.id}
                type="button"
                className="card bold-connector-card"
                data-connector={server.id}
                onClick={() => onOpen(server.id)}
              >
                <b>{server.label}</b>
                <span className="small muted bold-connector-card-url">{server.url}</span>
                <span className="small">{toolsLine(server.tools)}</span>
                <span className="bold-connector-card-agents">
                  {server.agentIds.length === 0 ? (
                    <span className="small muted">No agents yet</span>
                  ) : (
                    users.map((agent) => <AgentGlyph key={agent.id} agent={agent} size="xs" />)
                  )}
                </span>
              </button>
            )
          })}
        </div>
      )}
    </section>
  )
}
