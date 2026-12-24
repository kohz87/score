import type { AgentDetail } from '@score/contract'
import { Link } from 'react-router'
import { LoadProblem } from '../../components/LoadProblem.tsx'
import { useKnowledgeLive } from '../../routes/knowledge/knowledge-queries.ts'
import { MemoryAdd } from '../../routes/knowledge/memory/MemoryAdd.tsx'
import { MemoryFill } from '../../routes/knowledge/memory/MemoryFill.tsx'
import { useAgentMemory } from '../../routes/knowledge/memory/memory-queries.ts'
import { MemorySuggestions } from '../../routes/knowledge/memory/MemorySuggestions.tsx'
import '../bold-knowledge-memory.css'

const link = (path: string) => `/b/knowledge?note=${encodeURIComponent(path)}`

/** What the agent remembers, in short: its notes are in Knowledge, and are read and changed there. */
export function MemoryCard({ agent }: { agent: AgentDetail }) {
  const query = useAgentMemory(agent.id)
  useKnowledgeLive()
  const memory = query.data
  const first = memory?.notes[0]
  return (
    <section
      className="bold-agent-summary bold-agent-tile"
      id="agent-memory"
      aria-label={`What ${agent.name} remembers`}
    >
      {query.isPending && <p role="status">Loading memory…</p>}
      {query.isError && !memory && (
        <LoadProblem
          error={query.error}
          what="what it remembers"
          gone="This agent is gone."
          onRetry={() => void query.refetch()}
        />
      )}
      {memory && (
        <>
          <MemoryFill agent={undefined} name={agent.name} memory={memory} />
          <MemorySuggestions name={agent.name} memory={memory} />
          {memory.state === 'ready' &&
            (first ? (
              <Link className="btn sm" to={link(first.path)}>
                Open its {memory.notes.length === 1 ? 'note' : `${memory.notes.length} notes`} in
                Knowledge
              </Link>
            ) : (
              <>
                <p className="small muted">Nothing remembered yet.</p>
                <MemoryAdd agentId={agent.id} name={agent.name} onAdded={() => undefined} />
              </>
            ))}
        </>
      )}
    </section>
  )
}
