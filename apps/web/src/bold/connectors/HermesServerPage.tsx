import type { AgentSummary, ToolServer } from '@score/contract'
import { useState } from 'react'
import { AgentGlyph } from '../../components/AgentGlyph.tsx'
import { useRemoveConnection } from '../../routes/settings/settings-queries.ts'
import { agentDisplayName } from '../bold-agents.ts'
import { focusSoon, RemoveConfirm } from '../RemoveConfirm.tsx'
import { hermesState } from './connector-model.ts'
import { StateChip } from './ConnectorList.tsx'

// Score's own entry (the server's MCP_SERVER_NAME): agents reach Score through it, so it is never removed here (2.0.4).
const SCORE_TOOL_SERVER = 'score'

/** One tool server of Hermes agents: Score shows it and can remove it; Hermes keeps everything else. */
export function HermesServerPage({
  server,
  agents,
  onBack,
  onRemoved,
}: {
  server: ToolServer
  agents: AgentSummary[]
  onBack: () => void
  onRemoved: () => void
}) {
  const [removing, setRemoving] = useState(false)
  const { removeToolServer } = useRemoveConnection()
  const { usedBy } = server
  return (
    <>
      <button type="button" className="btn sm ghost bold-connector-back" onClick={onBack}>
        ← Connectors
      </button>
      <div className="bold-connector-head" data-tool-server={server.id}>
        <h1>{server.label}</h1>
        <StateChip state={hermesState(server)} />
        {server.id !== SCORE_TOOL_SERVER && (
          <button
            type="button"
            className="btn ghost bold-connector-acts"
            id="remove-tool"
            aria-label={`Remove ${server.label}`}
            aria-expanded={removing}
            onClick={() => {
              removeToolServer.reset()
              setRemoving(!removing)
            }}
          >
            Remove
          </button>
        )}
      </div>
      {removing && (
        <RemoveConfirm
          what={server.label}
          text={`Removes ${server.label} from Hermes. Agents drop it when the gateway restarts.`}
          pending={removeToolServer.isPending}
          error={removeToolServer.error}
          onCancel={() => {
            setRemoving(false)
            focusSoon('remove-tool')
          }}
          onRemove={() =>
            removeToolServer.mutate(server.id, {
              onSuccess: onRemoved,
            })
          }
        />
      )}
      <div className="bold-connector-two">
        <section className="card" aria-labelledby="connector-tools-title">
          <h3 id="connector-tools-title">Tools</h3>
          <p>
            This tool server is kept in Hermes. What each tool may do is set there and in Settings ›
            Rules, and testing it is done in Hermes too.
          </p>
          <p>Sign-in tokens stay in each agent’s own Hermes settings, never in Score.</p>
        </section>
        <section className="card" aria-labelledby="connector-agents-title">
          <h3 id="connector-agents-title">Which agents use it</h3>
          {usedBy === 'everyone' ? (
            <p>Every Hermes agent.</p>
          ) : usedBy.length === 0 ? (
            <p>No agents yet.</p>
          ) : (
            <ul className="bold-connector-users">
              {usedBy.map((id) => {
                const agent = agents.find((candidate) => candidate.id === id)
                return (
                  <li key={id}>
                    {agent && <AgentGlyph agent={agent} size="xs" decorative />}
                    {agent ? agentDisplayName(agent) : id}
                  </li>
                )
              })}
            </ul>
          )}
          <p className="small">Hermes sets this for each agent.</p>
        </section>
      </div>
    </>
  )
}
