import type { AgentSummary, McpServer, ToolServer } from '@score/contract'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { AgentGlyph } from '../../components/AgentGlyph.tsx'
import { useConnections } from '../../routes/settings/settings-queries.ts'
import { focusSoon } from '../RemoveConfirm.tsx'
import {
  connectorState,
  hermesState,
  placeOf,
  toolsLine,
  type ConnectorState,
} from './connector-model.ts'
import { useConnectors, useKeepConnector } from './connector-queries.ts'
import { ConnectorForm } from './ConnectorForm.tsx'
import { GoogleSignIn } from './GoogleSignIn.tsx'
import { HermesToolAdd } from './HermesToolAdd.tsx'
import { HERE } from './program-model.ts'
import { ProgramForm } from './ProgramForm.tsx'
import { googleMissing } from './sign-in-model.ts'

export const StateChip = ({ state }: { state: ConnectorState }) => (
  <span className="bold-connector-state" data-tone={state.tone}>
    {state.text}
  </span>
)

/** Every connector in one grid (prototype V.connectors): Score's own first, then Hermes' tool servers, marked as such. */
export function ConnectorList({
  agents,
  own,
  focusTitle = false,
  onOpen,
  onOpenHermes,
}: {
  agents: AgentSummary[]
  /** Agents on Score's own engine. */
  own: AgentSummary[]
  focusTitle?: boolean
  onOpen: (id: string) => void
  onOpenHermes: (id: string) => void
}) {
  const servers = useConnectors()
  const hermes = useConnections()
  const keep = useKeepConnector()
  const [adding, setAdding] = useState<'service' | 'program' | 'hermes-tool' | 'google' | null>(
    null,
  )
  const title = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    if (focusTitle) title.current?.focus()
  }, [focusTitle])
  const close = () => {
    setAdding(null)
    focusSoon('connector-add')
  }
  const Form = adding === 'program' ? ProgramForm : ConnectorForm
  const added = (server: McpServer) => {
    keep(server)
    onOpen(server.id)
  }
  const problems = (
    <>
      {servers.isError && (
        <p role="alert">
          Couldn’t load the connectors of Score’s own agents. Check that the Score server is
          running.{' '}
          <button type="button" className="link" onClick={() => void servers.refetch()}>
            Try again
          </button>
        </p>
      )}
      {hermes.isError && (
        <p role="alert">
          Couldn’t load the tool servers of Hermes agents.{' '}
          <button type="button" className="link" onClick={() => void hermes.refetch()}>
            Try again
          </button>
        </p>
      )}
    </>
  )
  return (
    <section className="bold-connector-list" aria-labelledby="connectors-title">
      <div className="bold-connector-head">
        <h1 id="connectors-title" ref={title} tabIndex={-1}>
          Connectors
        </h1>
        {adding === null && (
          <button
            type="button"
            className="btn ghost bold-connector-acts"
            id="connector-add"
            onClick={() => setAdding('service')}
          >
            <span aria-hidden="true">+</span> Add your own
          </button>
        )}
      </div>
      <p className="bold-lede">
        Services and tools your agents can use. Open one to see its tools and choose who may use it.
      </p>
      {adding === 'google' && <GoogleSignIn servers={servers.data ?? []} onClose={close} />}
      {adding !== null && adding !== 'google' && (
        <>
          <div className="seg bold-connector-for" role="group" aria-label="Which agents it is for">
            {(['service', 'hermes-tool'] as const).map((kind) => (
              <button
                key={kind}
                type="button"
                className={
                  (kind === 'hermes-tool') === (adding === 'hermes-tool') ? 'on' : undefined
                }
                aria-pressed={(kind === 'hermes-tool') === (adding === 'hermes-tool')}
                onClick={() => setAdding(kind)}
              >
                {kind === 'service' ? 'Agents on Score’s own engine' : 'Hermes agents'}
              </button>
            ))}
          </div>
          {adding !== 'hermes-tool' && (
            <div className="seg bold-connector-for" role="group" aria-label="What it is">
              {(['service', 'program'] as const).map((kind) => (
                <button
                  key={kind}
                  type="button"
                  className={adding === kind ? 'on' : undefined}
                  aria-pressed={adding === kind}
                  onClick={() => setAdding(kind)}
                >
                  {kind === 'service' ? 'A service with an address' : HERE}
                </button>
              ))}
            </div>
          )}
          {adding === 'hermes-tool' ? (
            <HermesToolAdd onClose={close} />
          ) : (
            <Form onDone={added} onClose={close} />
          )}
        </>
      )}
      {(servers.isPending || hermes.isPending) && <p role="status">Loading connectors…</p>}
      {servers.isError && hermes.isError ? <div className="page-empty">{problems}</div> : problems}
      <div className="bold-connector-grid">
        {servers.data?.map((server) => (
          <ScoreCard key={server.id} server={server} agents={own} onOpen={onOpen} />
        ))}
        {hermes.data?.toolServers.map((server) => (
          <HermesCard key={server.id} server={server} agents={agents} onOpen={onOpenHermes} />
        ))}
        {servers.data &&
          adding !== 'google' &&
          googleMissing(servers.data).map(({ name, line }) => (
            <Card
              key={name}
              name={name}
              state={{ text: 'Not connected', tone: 'quiet' }}
              line={line}
              onOpen={() => setAdding('google')}
            >
              Sign in with Google
            </Card>
          ))}
      </div>
    </section>
  )
}

function Card({
  name,
  state,
  line,
  children,
  onOpen,
  ...mark
}: {
  name: string
  state: ConnectorState
  line: string
  children: ReactNode
  onOpen: () => void
  'data-connector'?: string
  'data-tool-server'?: string
}) {
  return (
    <button type="button" className="card bold-connector-card" onClick={onOpen} {...mark}>
      <span className="bold-connector-card-head">
        <b>{name}</b>
        <StateChip state={state} />
      </span>
      <span className="bold-connector-card-line">{line}</span>
      <span className="bold-connector-card-agents">{children}</span>
    </button>
  )
}

const Marks = ({ agents }: { agents: AgentSummary[] }) =>
  agents.map((agent) => <AgentGlyph key={agent.id} agent={agent} size="xs" />)

function ScoreCard({
  server,
  agents,
  onOpen,
}: {
  server: McpServer
  agents: AgentSummary[]
  onOpen: (id: string) => void
}) {
  return (
    <Card
      data-connector={server.id}
      name={server.label}
      state={connectorState(server)}
      line={
        server.tools.some((tool) => !tool.gone)
          ? `${placeOf(server)} · ${toolsLine(server.tools)}`
          : placeOf(server)
      }
      onOpen={() => onOpen(server.id)}
    >
      {server.agentIds.length === 0 ? (
        'No agents yet'
      ) : (
        <Marks agents={agents.filter((agent) => server.agentIds.includes(agent.id))} />
      )}
    </Card>
  )
}

function HermesCard({
  server,
  agents,
  onOpen,
}: {
  server: ToolServer
  agents: AgentSummary[]
  onOpen: (id: string) => void
}) {
  const { usedBy } = server
  return (
    <Card
      data-tool-server={server.id}
      name={server.label}
      state={hermesState(server)}
      line="Tool server in Hermes"
      onOpen={() => onOpen(server.id)}
    >
      {usedBy === 'everyone' ? (
        'Every Hermes agent'
      ) : usedBy.length === 0 ? (
        'No agents yet'
      ) : (
        <Marks agents={agents.filter((agent) => usedBy.includes(agent.id))} />
      )}
    </Card>
  )
}
