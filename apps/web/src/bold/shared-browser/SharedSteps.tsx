import type { AgentSummary } from '@score/contract'
import { useState } from 'react'
import { useStreamQuery } from '../../data/query-client.ts'
import { clock } from '../../live/resolved.ts'
import { agentDisplayName } from '../bold-agents.ts'
import { sharedStepsQuery } from './shared-browser-queries.ts'

const NEWEST = 6

/** What agents did in it last, whoever it was, the newest last as on an agent's own screen. */
export function SharedSteps({ agents }: { agents: AgentSummary[] }) {
  const steps = useStreamQuery(sharedStepsQuery)
  const [all, setAll] = useState(false)
  const items = steps.data ?? []
  const nameOf = (id: string) => {
    const agent = agents.find((one) => one.id === id)
    return agent ? agentDisplayName(agent) : id
  }
  return (
    <section className="bold-screen-card" aria-label="What agents did here">
      <h2>Steps</h2>
      {steps.status === 'error' && !steps.data ? (
        <p className="bold-screen-quiet">Score can’t read the steps now.</p>
      ) : (
        items.length === 0 && (
          <p className="bold-screen-quiet">
            {steps.data ? 'Nothing yet. Steps show up here as they happen.' : 'Loading…'}
          </p>
        )
      )}
      {items.length > 0 && (
        <ol className="bold-sb-steps">
          {items.slice(all ? 0 : -NEWEST).map((step) => (
            <li key={`${step.agentId} ${step.seq}`}>
              <span>{step.caption}</span>
              <small>
                {nameOf(step.agentId)} · <time dateTime={step.at}>{clock(step.at)}</time>
              </small>
            </li>
          ))}
        </ol>
      )}
      {items.length > NEWEST && (
        <button type="button" className="link" aria-expanded={all} onClick={() => setAll(!all)}>
          {all ? 'Newest steps only' : `Show all ${items.length}`}
        </button>
      )}
    </section>
  )
}
