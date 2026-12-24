import type { AgentDetail, AgentSummary } from '@score/contract'
import { Link, useLocation } from 'react-router'
import { AgentGlyph } from '../../components/AgentGlyph.tsx'
import { agentDisplayName, agentMood, agentStateLabel, canTalkTo } from '../bold-agents.ts'
import { boldAgentScreenLink } from '../bold-links.ts'
import { agentCan } from './engine-sections.ts'
import { AgentMoreMenu } from './AgentMoreMenu.tsx'
import { MainAgentItem } from '../home/MainAgentItem.tsx'

/** The head (v2 prototype): the way back; look, name, role, one status line; Message, Pause, Its screen and the ⋯ menu. */
export function AgentHeader({
  agent,
  agents,
  waiting,
  inFlight,
  failed,
  pausePending,
  terminalOffered,
  canRemove,
  onEdit,
  onPause,
  onRemove,
}: {
  agent: AgentDetail
  agents: AgentSummary[]
  waiting: boolean
  inFlight: boolean
  /** The pause action that failed last, so the button can repeat it. */
  failed: 'pause' | 'resume' | null | undefined
  pausePending: boolean
  terminalOffered: boolean
  canRemove: boolean
  onEdit: () => void
  onPause: () => void
  onRemove: () => void
}) {
  const location = useLocation()
  const name = agentDisplayName(agent)
  const manager = agents.find((item) => item.id === agent.reportsTo)
  const paused = agent.status === 'paused'
  const screen = agent.served && agentCan(agent, 'screen')
  const pauseLabel = failed
    ? `${failed === 'pause' ? 'Pause' : 'Resume'} again`
    : paused
      ? 'Resume'
      : 'Pause'
  const showPause = !inFlight && agent.lifecycle?.state !== 'removed'
  return (
    <div className="pagehead bold-agent-head" id="agent-overview">
      <Link className="btn sm ghost bold-agent-back" to="/b/agents" aria-label="Back to agents">
        <span aria-hidden="true">←</span> Agents
      </Link>
      <AgentGlyph agent={agent} size="md" decorative lively mood={agentMood(agent)} />
      <div className="bold-agent-who">
        <div className="bold-agent-namerow">
          <h1 className="big" id="agent-title">
            {name}
          </h1>
          <span className="muted bold-agent-role">{agent.role}</span>
        </div>
        <div className="bold-agent-line">
          <span aria-live="polite" className="bold-agent-state">
            {manager ? (
              <>
                reports to{' '}
                <Link to={`/b/agents/${encodeURIComponent(manager.id)}`}>{manager.name}</Link>
              </>
            ) : (
              <>reports to {agent.reportsTo ?? 'no one'}</>
            )}
            {' · '}
            {waiting ? (
              <Link className="link" to="/b">
                {agentStateLabel({ ...agent, status: 'waiting' })}
                {agent.activity ? ` · ${agent.activity}` : ''}
              </Link>
            ) : (
              <>
                {agentStateLabel(agent)}
                {agent.activity && agent.status === 'working' ? ` · ${agent.activity}` : ''}
              </>
            )}
          </span>
        </div>
      </div>
      <span className="row wrap bold-agent-actions">
        {canTalkTo(agent) && (
          <Link className="btn ghost" to={`/b?with=${encodeURIComponent(agent.id)}`}>
            Message
          </Link>
        )}
        {showPause && (
          <button
            type="button"
            className="btn ghost"
            aria-label={`${pauseLabel} ${name}`}
            disabled={pausePending}
            onClick={onPause}
          >
            {pauseLabel}
          </button>
        )}
        {screen && (
          <Link className="btn ghost bold-agent-watch" to={boldAgentScreenLink(agent.id)}>
            Its screen
          </Link>
        )}
        <AgentMoreMenu>
          {(close) => (
            <>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  close()
                  onEdit()
                }}
              >
                Change name, role and look
              </button>
              <MainAgentItem agentId={agent.id} close={close} />
              {/* 3.11.0 (owner): the agent's own CLI in Score's Terminal (same password/passkey lock). */}
              {terminalOffered && canTalkTo(agent) && (
                <Link
                  role="menuitem"
                  to={`/b/terminal?agent=${encodeURIComponent(agent.id)}`}
                  state={{ terminalFrom: `${location.pathname}${location.search}` }}
                  onClick={close}
                >
                  Open live session
                </Link>
              )}
              {canRemove && (
                <button
                  type="button"
                  role="menuitem"
                  className="bold-agent-remove"
                  onClick={() => {
                    close()
                    onRemove()
                  }}
                >
                  Remove {name}
                </button>
              )}
            </>
          )}
        </AgentMoreMenu>
      </span>
    </div>
  )
}
