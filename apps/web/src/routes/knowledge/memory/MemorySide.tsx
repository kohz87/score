import type { AgentSummary } from '@score/contract'
import { knowledgeFailure } from '../knowledge-queries.ts'
import { MemoryFill } from './MemoryFill.tsx'
import type { Reader } from './memory-places.ts'
import { useAgentMemory } from './memory-queries.ts'
import { MemorySuggestions } from './MemorySuggestions.tsx'

/** The first card beside a note of memory. */
export function MemorySide({
  reader,
  agents,
  before,
  onChanged,
  onOpenPath,
}: {
  /** Null: the agent is gone, or the note belongs to none. */
  reader: Reader | null
  agents: readonly AgentSummary[]
  before?: (() => Promise<boolean>) | undefined
  onChanged?: (() => void) | undefined
  onOpenPath?: ((path: string) => void) | undefined
}) {
  const memory = useAgentMemory(reader?.agentId ?? null)
  if (!reader)
    return (
      <section className="kn-panel" aria-label="Memory">
        <p className="kn-muted">No agent reads this note. Only you see it.</p>
      </section>
    )
  return (
    <section className="kn-panel kn-mem" aria-label={`What ${reader.name} remembers`}>
      {memory.isPending && <p role="status">Loading…</p>}
      {memory.isError && !memory.data && (
        <p role="alert">{knowledgeFailure(memory.error, 'load what it remembers')}</p>
      )}
      {memory.data && (
        <>
          <MemoryFill
            agent={agents.find((agent) => agent.id === reader.agentId)}
            name={reader.name}
            memory={memory.data}
            onOpenPath={onOpenPath}
          />
          <MemorySuggestions
            name={reader.name}
            memory={memory.data}
            before={before}
            onChanged={onChanged}
          />
        </>
      )}
    </section>
  )
}
