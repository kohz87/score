import type { AgentSummary } from '@score/contract'
import { useEffect } from 'react'
import { Link } from 'react-router'
import { AgentGlyph } from '../../components/AgentGlyph.tsx'
import { useStreamQueryRefetch } from '../../data/query-client.ts'
import { agentDisplayName } from '../bold-agents.ts'
import { homeQuery } from './home-queries.ts'
import { useChooseMain } from './use-choose-main.ts'

/** Home while there is no main agent. */
export function ChooseMain({ candidates }: { candidates: AgentSummary[] }) {
  const { choose, busy, error } = useChooseMain()
  // Agents come and go while nobody looks here.
  const refetch = useStreamQueryRefetch(homeQuery)
  useEffect(() => void refetch(), [refetch])
  return (
    <div className="bold-page bold-home-choose" data-ui-page="home">
      <header>
        <h1>Choose your main agent</h1>
        <p>
          It is the one you talk to on Home. It does what you ask, or gives the work to another
          agent or a room and brings you the result. For that it sees the names of your agents and
          rooms.
        </p>
      </header>
      {candidates.length === 0 ? (
        <p>
          Only an agent that Score runs itself can be the main agent, and there is none yet.{' '}
          <Link to="/b/agents">Go to Agents</Link>
        </p>
      ) : (
        <ul>
          {candidates.map((agent) => (
            <li key={agent.id} className="card">
              <div className="bold-home-pick">
                <AgentGlyph agent={agent} size="md" decorative />
                <span className="bold-home-name">
                  <b>{agentDisplayName(agent)}</b>
                  <span className="bold-home-quiet">{agent.role || 'No role set'}</span>
                </span>
              </div>
              {agent.model && <span className="bold-home-quiet">{agent.model.label}</span>}
              <button
                type="button"
                className="btn"
                disabled={busy}
                aria-label={`Choose ${agentDisplayName(agent)}`}
                onClick={() => void choose(agent.id)}
              >
                Choose
              </button>
            </li>
          ))}
        </ul>
      )}
      {error && (
        <p className="bold-home-error" role="alert">
          {error}
        </p>
      )}
    </div>
  )
}
