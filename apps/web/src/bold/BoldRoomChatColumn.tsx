import type { AgentSummary, OutsideSession } from '@score/contract'
import { useMemo } from 'react'
import { useReadAhead } from '../data/query-client.ts'
import { agentDisplayName } from './bold-agents.ts'
import { RoomHead } from './chats/RoomHead.tsx'
import type { HeadSlots } from './chats/room-head-slots.ts'
import { DirectChat } from './direct/DirectChat.tsx'
import { directChatsQuery } from './direct/direct-queries.ts'
import { RemovedDirect } from './direct/RemovedDirect.tsx'
import { BoldTeamRoom } from './room/BoldTeamRoom.tsx'

export function BoldRoomChatColumn({
  directMode,
  directId,
  directAgent,
  agents,
  agentsPending,
  phone,
  covered,
  hidden,
  head,
  onChatInfo,
  onOpenElsewhere,
  onOpenThread,
  onShowGraph,
}: {
  directMode: boolean
  /** The agent the address names, on the team or not. */
  directId: string | null
  directAgent: AgentSummary | undefined
  agents: AgentSummary[]
  agentsPending: boolean
  phone: boolean
  /** The side sheet lies over the conversation. */
  covered: boolean
  /** Full screen: the column stays mounted, so drafts, half-made decisions and the scroll place survive. */
  hidden: boolean
  head: HeadSlots
  onChatInfo: () => void
  onOpenElsewhere: (session: OutsideSession) => void
  onOpenThread: (jobId: string | null) => void
  onShowGraph: (jobId: string) => void
}) {
  // Asked for while the agents are still being read; an agent that turns out to be gone isn't asked for again.
  const early = directId !== null && (directAgent !== undefined || agentsPending) ? directId : null
  useReadAhead(useMemo(() => (early === null ? null : directChatsQuery(early)), [early]))
  return (
    <section
      className="roomcol"
      aria-label={directAgent ? `Chat with ${agentDisplayName(directAgent)}` : 'Team room'}
      inert={covered}
      hidden={hidden}
    >
      {directMode ? (
        directAgent ? (
          <DirectChat
            key={directAgent.id}
            agent={directAgent}
            agents={agents}
            head={head}
            onChatInfo={onChatInfo}
          />
        ) : agentsPending ? (
          <>
            {/* No agent to show yet: the head still carries the picker, so another chat can be opened. */}
            <RoomHead
              kicker="Direct chat"
              title="Chats"
              select={head.picker}
              chips={null}
              menu={null}
              panel={null}
            />
            <p className="bold-stream-note bold-dm-status" role="status">
              Opening your chats…
            </p>
          </>
        ) : (
          <RemovedDirect key={directId} agentId={directId ?? ''} head={head} />
        )
      ) : (
        <BoldTeamRoom
          agents={agents}
          phone={phone}
          head={head}
          onOpenElsewhere={onOpenElsewhere}
          onOpenThread={onOpenThread}
          onShowGraph={onShowGraph}
          externalDeletedNotice
        />
      )}
    </section>
  )
}
