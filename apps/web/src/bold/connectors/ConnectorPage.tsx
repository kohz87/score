import type { AgentSummary, McpServer } from '@score/contract'
import { useState } from 'react'
import { AgentGlyph } from '../../components/AgentGlyph.tsx'
import { agentDisplayName } from '../bold-agents.ts'
import { focusSoon, RemoveConfirm } from '../RemoveConfirm.tsx'
import { settingProblem } from '../setting-problem.ts'
import { connectorState, toolsLine } from './connector-model.ts'
import { StateChip } from './ConnectorList.tsx'
import {
  useConnectorAgents,
  useConnectors,
  useKeepConnector,
  useRemoveConnector,
  useTestConnector,
} from './connector-queries.ts'
import { ConnectorAnswered } from './ConnectorAnswered.tsx'
import { ConnectorForm } from './ConnectorForm.tsx'
import { ConnectorTools } from './ConnectorTools.tsx'
import { HERE, NETWORKS } from './program-model.ts'
import { ProgramForm } from './ProgramForm.tsx'
import { ProgramPanel } from './ProgramPanel.tsx'
import { SignInPanel } from './SignInPanel.tsx'
import { sharedWith, waitsForPerson } from './sign-in-model.ts'

const GONE = 'This connector is gone. It was removed somewhere else.'

/** One connector of Score's own agents (prototype V.connectors, one selected): its address, tools and agents. */
export function ConnectorPage({
  server,
  agents,
  onBack,
}: {
  server: McpServer
  /** Those that can use it: agents on Score's own engine. Null: not read yet. */
  agents: AgentSummary[] | null
  onBack: () => void
}) {
  const [open, setOpen] = useState<'change' | 'remove' | null>(null)
  const [notice, setNotice] = useState('')
  const keep = useKeepConnector()
  const servers = useConnectors().data ?? [server]
  const other = sharedWith(server, servers)
  const test = useTestConnector()
  const tick = useConnectorAgents()
  const remove = useRemoveConnector()
  const toggle = (what: 'change' | 'remove') => {
    remove.reset()
    setNotice('')
    setOpen(open === what ? null : what)
  }
  const runTest = () => {
    setNotice('')
    test.mutate(server.id, {
      onSuccess: (now) =>
        setNotice(
          waitsForPerson(now)
            ? 'It wants you to sign in.'
            : `It answered. ${toolsLine(now.tools)}.`,
        ),
    })
  }
  const { program } = server
  const Form = program ? ProgramForm : ConnectorForm
  const kept = program
    ? 'the values you gave it, its code and the folder it kept things in'
    : `its ${server.signIn ? 'sign-in' : 'token'}`
  return (
    <>
      <button type="button" className="btn sm ghost bold-connector-back" onClick={onBack}>
        ← Connectors
      </button>
      <div className="bold-connector-head">
        <h1>{server.label}</h1>
        <StateChip state={connectorState(server)} />
        <div className="row wrap bold-connector-acts">
          <button
            type="button"
            className="btn"
            disabled={test.isPending || (program && program.state !== 'ready')}
            onClick={runTest}
          >
            {test.isPending ? 'Testing…' : 'Test'}
          </button>
          {program?.state !== 'broken' && (
            <button
              type="button"
              className="btn ghost"
              id="connector-change"
              aria-expanded={open === 'change'}
              onClick={() => toggle('change')}
            >
              Change
            </button>
          )}
          <button
            type="button"
            className="btn ghost"
            id="connector-remove"
            aria-expanded={open === 'remove'}
            onClick={() => toggle('remove')}
          >
            Remove
          </button>
        </div>
      </div>
      <p className="bold-connector-address">
        {program ? HERE : <code>{server.url}</code>}
        <span className="muted">
          {server.local && !program ? 'On your own network · ' : ''}
          {program
            ? program.state !== 'broken' && NETWORKS[program.network]
            : server.signIn
              ? waitsForPerson(server)
                ? 'Not signed in'
                : 'Signed in'
              : server.hasSecret
                ? 'Token stored'
                : 'No token'}
        </span>
      </p>
      {notice && <p role="status">{notice}</p>}
      {test.isError && <p role="alert">{settingProblem(test.error, GONE).text}</p>}
      {program && (
        <ProgramPanel server={server} program={program} onChange={keep} onApproved={runTest} />
      )}
      {server.signIn && <SignInPanel key={server.signIn.state} server={server} servers={servers} />}
      {open === 'change' && (
        <Form
          server={server}
          onDone={(now) => {
            keep(now)
            setOpen(null)
            const asks = now.program && now.program.state !== 'ready'
            setNotice(asks ? 'Saved.' : 'Saved. Press Test to read its tools again.')
            focusSoon('connector-change')
          }}
          onClose={() => {
            setOpen(null)
            focusSoon('connector-change')
          }}
        />
      )}
      {open === 'remove' && (
        <RemoveConfirm
          what={server.label}
          text={
            other
              ? `Removes ${server.label} and its tools from Score’s own agents. The sign-in stays for ${other.label}, and still covers what you ticked for ${server.label}: to end that, choose “Sign in again with less” on the page of ${other.label}.`
              : `Removes ${server.label}, ${kept}, and its tools from Score’s own agents. Its ID can’t be used again.`
          }
          pending={remove.isPending}
          error={remove.error}
          onCancel={() => {
            setOpen(null)
            focusSoon('connector-remove')
          }}
          onRemove={() => remove.mutate(server.id, { onSuccess: onBack })}
        />
      )}
      <div className="bold-connector-two">
        <div className="bold-connector-left">
          <ConnectorTools server={server} />
          <ConnectorAnswered server={server} />
        </div>
        <section className="card" aria-labelledby="connector-agents-title">
          <h3 id="connector-agents-title">Which agents may use it</h3>
          {agents?.length === 0 && (
            <p className="muted">No agent runs on Score’s own engine yet.</p>
          )}
          <div className="bold-connector-ticks">
            {agents?.map((agent) => (
              <label key={agent.id} className="check">
                <input
                  type="checkbox"
                  checked={server.agentIds.includes(agent.id)}
                  disabled={tick.isPending}
                  onChange={(event) =>
                    tick.mutate({
                      id: server.id,
                      agentIds: event.target.checked
                        ? [...server.agentIds, agent.id]
                        : server.agentIds.filter((id) => id !== agent.id),
                    })
                  }
                />
                <AgentGlyph agent={agent} size="xs" decorative />
                {agentDisplayName(agent)}
              </label>
            ))}
          </div>
          {tick.isError && <p role="alert">{settingProblem(tick.error, GONE).text}</p>}
          <p className="small muted">
            Workflows use the connectors of the agent running each step.
          </p>
        </section>
      </div>
    </>
  )
}
