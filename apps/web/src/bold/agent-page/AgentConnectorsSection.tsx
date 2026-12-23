import type { AgentDetail, McpServer } from '@score/contract'
import { useState, type ReactNode } from 'react'
import { Link } from 'react-router'
import { useConnectors, useConnectorAgents } from '../connectors/connector-queries.ts'
import { toolsLine } from '../connectors/connector-model.ts'
import { settingProblem } from '../setting-problem.ts'

/** Tools of an agent on Score's own engine: the connectors it may use, ticked here as on the connector's own page. */
export function AgentConnectorsSection({
  agent,
  children,
}: {
  agent: AgentDetail
  /** Its screen, before the connectors. */
  children?: ReactNode
}) {
  const servers = useConnectors()
  const save = useConnectorAgents()
  const [saving, setSaving] = useState<string | null>(null)

  function toggle(server: McpServer, on: boolean) {
    setSaving(server.id)
    const others = server.agentIds.filter((id) => id !== agent.id)
    save.mutate(
      { id: server.id, agentIds: on ? [...others, agent.id] : others },
      { onSettled: () => setSaving(null) },
    )
  }
  return (
    <section
      className="bold-agent-section"
      id="agent-section-tools"
      aria-labelledby="agent-section-tools-title"
    >
      <h2 id="agent-section-tools-title">Tools</h2>
      <p className="bold-agent-gap">
        Commands and files in its folder, web pages, and the connectors ticked here.
      </p>
      {children}
      {servers.isPending && <p role="status">Loading connectors…</p>}
      {servers.isError && (
        <p role="alert">
          Couldn’t load the connectors.{' '}
          <button type="button" className="link" onClick={() => void servers.refetch()}>
            Try again
          </button>
        </p>
      )}
      {servers.data?.length === 0 && (
        <p className="muted">
          No connectors yet.{' '}
          <Link className="link" to="/b/connectors">
            Add one in Connectors
          </Link>
        </p>
      )}
      {(servers.data?.length ?? 0) > 0 && (
        <div className="bold-connector-ticks" role="group" aria-label="Connectors it may use">
          {servers.data!.map((server) => (
            <label key={server.id} className="check">
              <input
                type="checkbox"
                checked={server.agentIds.includes(agent.id)}
                disabled={saving !== null}
                onChange={(event) => toggle(server, event.target.checked)}
              />
              <span>
                <b>{server.label}</b>
                <span className="small muted">{toolsLine(server.tools)}</span>
              </span>
            </label>
          ))}
        </div>
      )}
      {save.isError && (
        <p role="alert">
          {
            settingProblem(save.error, 'This connector is gone. It was removed somewhere else.')
              .text
          }
        </p>
      )}
    </section>
  )
}
