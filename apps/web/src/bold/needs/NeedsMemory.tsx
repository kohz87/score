import type { AgentSummary, MemoryWaiting } from '@score/contract'
import { Link } from 'react-router'
import { agentName } from '../../routes/knowledge/memory/memory-places.ts'

/** Agents with something to remember or forget (RT.U2-13): a quiet row each, that no number counts. It can wait. */
export function NeedsMemory({
  waiting,
  agents,
}: {
  waiting: MemoryWaiting['items']
  agents: readonly AgentSummary[]
}) {
  return (
    <section className="bold-needs-section" aria-label="Memory">
      {waiting.map(({ agentId, count, note }) => {
        const name = agentName(agents, agentId)
        return (
          <div key={agentId} className="bold-needs-run bold-needs-quiet" data-protected="flex">
            <span>
              {name} suggests {count === 1 ? 'one change' : `${count} changes`} to what it
              remembers.
            </span>
            <Link
              className="btn sm ghost"
              aria-label={`Look at what ${name} suggests`}
              to={
                note === null
                  ? `/b/agents/${encodeURIComponent(agentId)}#agent-memory`
                  : `/b/knowledge?note=${encodeURIComponent(note)}`
              }
            >
              Look
            </Link>
          </div>
        )
      })}
    </section>
  )
}
