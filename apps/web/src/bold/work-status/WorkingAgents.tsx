import type { AgentSummary } from '@score/contract'
import { AgentsInChat } from '../chats/AgentsInChat.tsx'
import { stateWords } from './work-model.ts'
import { useChatWork } from './work-queries.ts'
import { nameIn } from './WorkRows.tsx'

/** The agent of a one-to-one chat, with what it does in this chat. */
export function WorkingAgents({
  roomId,
  jobId,
  members,
  onNavigate,
}: {
  roomId: string
  jobId: string | null
  members: AgentSummary[]
  onNavigate: () => void
}) {
  const words = stateWords(useChatWork(roomId, jobId), nameIn(members))
  return (
    <AgentsInChat
      members={members.map((agent) => ({ agent, state: words.get(agent.id) ?? null }))}
      onNavigate={onNavigate}
    />
  )
}
