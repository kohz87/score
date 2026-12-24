import type { AgentSummary } from '@score/contract'
import { useContext, type ReactNode } from 'react'
import { Link } from 'react-router'
import { AgentGlyph } from '../components/AgentGlyph.tsx'
import { runtimeLabel } from '../components/runtime-label.ts'
import { StreamContext, useStreamQuery } from '../data/query-client.ts'
import { useMediaQuery } from '../data/use-media.ts'
import { agentsQuery } from '../routes/chat/queries.ts'
import { useNow, useTeamPause } from '../data/team-pause.ts'
import { useWeekReport } from '../routes/reports/reports-queries.ts'
import { agentFigures, type AgentFigure } from './agent-figures.ts'
import { agentDisplayName, agentMood, agentStateLabel, canTalkTo } from './bold-agents.ts'
import { pairingProblem } from './bold-errors.ts'
import { AgentMoreMenu } from './agent-page/AgentMoreMenu.tsx'
import { BoldAddAgent } from './BoldAddAgent.tsx'
import { PastAgentsNews } from './PastAgentsNews.tsx'
import { allTasksQuery } from './room/task-queries.ts'
import { SubagentSetupCard } from './SubagentSetupCard.tsx'
import './bold-team.css'
import './agent-page/agent-head.css'

const PHONE = '(max-width: 860px)'

const STATE_KIND: Partial<Record<AgentSummary['status'], string>> = {
  paused: 'paused',
  waiting: 'needs',
}

/** One agent: mark, name and role; state and engine; model; figures. The name's link covers the card. */
function AgentCard({ agent, figures }: { agent: AgentSummary; figures: AgentFigure[] }) {
  const word = agentStateLabel(agent)
  return (
    <article className="agentcard bold-agentcard">
      <div className="bold-agentcard-top">
        <AgentGlyph agent={agent} size="md" decorative mood={agentMood(agent)} />
        <div className="bold-agentcard-name">
          <Link to={`/b/agents/${encodeURIComponent(agent.id)}`}>{agentDisplayName(agent)}</Link>
          <span className="bold-agentcard-role">{agent.role || 'No role set'}</span>
        </div>
        {canTalkTo(agent) && (
          <Link
            className="icon-btn bold-agentcard-message"
            to={`/b?with=${encodeURIComponent(agent.id)}`}
            aria-label="Message"
            title={`Message ${agentDisplayName(agent)}`}
          >
            <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
              <path
                d="M4 5h16v11H9l-5 4z"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinejoin="round"
              />
            </svg>
          </Link>
        )}
      </div>
      <div className="bold-agentcard-tags">
        <span className="bold-agentcard-state" data-state={STATE_KIND[agent.status] ?? 'fine'}>
          {word.charAt(0).toUpperCase() + word.slice(1)}
        </span>
        <span className="bold-agentcard-engine">{runtimeLabel(agent.runtime) ?? 'Hermes'}</span>
      </div>
      {agent.model && <span className="bold-agentcard-model">{agent.model.label}</span>}
      {agent.activity && (
        <span className="bold-agentcard-activity" title={agent.activity}>
          {agent.activity}
        </span>
      )}
      {figures.length > 0 && (
        <dl className="bold-agentcard-figures">
          {figures.map((figure) => (
            <div key={figure.label}>
              <dt>{figure.label}</dt>
              <dd>{figure.value.toLocaleString('en-GB')}</dd>
            </div>
          ))}
        </dl>
      )}
    </article>
  )
}

/** The Agents page as in the v2 prototype (RT.U1-10): the title and Add, one line, a grid of compact cards. */
export function BoldTeam() {
  const phone = useMediaQuery(PHONE)
  const agents = useStreamQuery(agentsQuery)
  const context = useContext(StreamContext)
  const tasks = useStreamQuery(allTasksQuery)
  const week = useWeekReport()
  const now = useNow()
  const pause = useTeamPause()
  const visible = agents.data?.filter((agent) => agent.lifecycle?.state !== 'removed') ?? []
  const none = agents.data !== undefined && agents.status !== 'error' && visible.length === 0
  const paused = now.data?.paused ?? false

  let body: ReactNode
  if (agents.status === 'pending' && !agents.data)
    body = (
      <p className="bold-team-status" role="status">
        Loading agents…
      </p>
    )
  else if (agents.status === 'error')
    body = (
      <section className="card bold-team-status" role="alert">
        <h2>Couldn’t load the team</h2>
        <p className="muted">Check that the Score server is running, then try again.</p>
        <button
          type="button"
          className="btn sm"
          onClick={() => void context?.queries.register(agentsQuery).refetch()}
        >
          Try again
        </button>
      </section>
    )
  else if (none)
    body = (
      <section className="page-empty">
        <h2>No agents yet</h2>
        <p>Agents you add appear here.</p>
        <Link className="btn primary" to="/b/agents?add=agent">
          Add your first agent
        </Link>
      </section>
    )
  else
    body = (
      <div className="bold-team-grid">
        {visible.map((agent) => (
          <AgentCard
            key={agent.id}
            agent={agent}
            figures={agentFigures(agent, tasks.data?.tasks, week.data?.byAgent)}
          />
        ))}
      </div>
    )

  const setPaused = (next: boolean) => pause.mutate({ paused: next })

  return (
    <section className="page bold-team" aria-labelledby="bold-team-title">
      <header className="bold-team-top">
        <div className="pagehead">
          <h1 className="big grow" id="bold-team-title">
            Agents
          </h1>
          {now.data && !paused && (
            <AgentMoreMenu>
              {(close) => (
                <button
                  type="button"
                  role="menuitem"
                  disabled={pause.isPending}
                  onClick={() => {
                    close()
                    setPaused(true)
                  }}
                >
                  <span className="bold-team-pause">
                    Pause everyone
                    <span className="small muted">
                      Agents finish their current step, then wait until you resume. Apps ask no
                      model and get no new data.
                    </span>
                  </span>
                </button>
              )}
            </AgentMoreMenu>
          )}
          <BoldAddAgent agents={visible} phone={phone} first={none} />
        </div>
        <p className="bold-lede">Who is on the team, what each is doing and what it runs on.</p>
      </header>
      {paused && (
        <p className="bold-team-paused">
          <span role="status">
            Everyone is paused. Agents wait until you resume, and apps ask no model and get no new
            data.
          </span>
          <button
            type="button"
            className="btn sm"
            disabled={pause.isPending}
            onClick={() => setPaused(false)}
          >
            Resume everyone
          </button>
        </p>
      )}
      {pause.error && (
        <p className="bold-team-error" role="alert">
          {pairingProblem(pause.error) ??
            `Couldn’t ${paused ? 'resume' : 'pause'} the team. Try again.`}
        </p>
      )}
      <PastAgentsNews />
      <SubagentSetupCard />
      {body}
    </section>
  )
}
