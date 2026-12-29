import type { AgentSummary } from '@score/contract'
import type { ReactNode } from 'react'
import { AgentsInChat } from './AgentsInChat.tsx'
import type { ChatResultsRead } from './chat-results-queries.ts'
import { FilesAndResults } from './FilesResults.tsx'

/** The panel's Results tab: what the chat made, then its agents and their screens. */
export function PanelResults({
  work,
  goal,
  jobId,
  chat,
  agentIds,
  agents,
  members,
  inChat,
  visible,
  onNavigate,
  onFiles,
}: {
  /** The steps that its agents keep, and what runs beside them. */
  work?: ReactNode
  /** The goal of this chat. */
  goal?: ReactNode
  jobId: string | null
  chat: ChatResultsRead
  /** The job's own agents, whose screens' frames refresh the files. */
  agentIds: readonly string[]
  agents: AgentSummary[]
  /** The chat's agents. */
  members: AgentSummary[]
  /** Instead of them, in a room: with what each does for the goal. */
  inChat?: ReactNode
  visible: boolean
  onNavigate: () => void
  onFiles: () => void
}) {
  return (
    <div className="sidebody">
      {work}
      {goal}
      <FilesAndResults
        jobId={jobId}
        chat={chat}
        agents={agents}
        visible={visible}
        agentIds={agentIds}
        onFiles={onFiles}
      />
      {inChat ?? (
        <AgentsInChat members={members.map((agent) => ({ agent }))} onNavigate={onNavigate} />
      )}
    </div>
  )
}
