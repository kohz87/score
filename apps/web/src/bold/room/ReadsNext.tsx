import type { AgentSummary, Job } from '@score/contract'
import { useEffect, useState } from 'react'
import { agentDisplayName } from '../bold-agents.ts'

/** A free agent begins at once: a line that comes and goes within this would only flicker. */
const QUIET_MS = 800

/** Under the person's message while it waits: who reads it next (RT.U3-17). */
export function ReadsNext({
  messageId,
  jobs,
  agents,
}: {
  messageId: string
  jobs: Job[]
  agents: AgentSummary[]
}) {
  const readers = jobs
    .flatMap((job) => job.waitingMessages ?? [])
    .filter((one) => one.messageId === messageId)
    .flatMap(({ agentId }) => agents.find((agent) => agent.id === agentId) ?? [])
  return readers.length > 0 ? <ReadsLine names={readers.map(agentDisplayName)} /> : null
}

export function ReadsLine({ names }: { names: string[] }) {
  const [shown, setShown] = useState(false)
  useEffect(() => {
    const timer = setTimeout(() => setShown(true), QUIET_MS)
    return () => clearTimeout(timer)
  }, [])
  if (!shown) return null
  const who = new Intl.ListFormat('en', { type: 'conjunction' }).format(names)
  return (
    <p className="bold-reads-next" role="status">
      {who} {names.length === 1 ? 'reads' : 'read'} this next
    </p>
  )
}
