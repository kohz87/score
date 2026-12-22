import type { AgentSummary, Job, OutsideSession } from '@score/contract'
import { agentDisplayName } from './bold-agents.ts'
import { RoomHead } from './chats/RoomHead.tsx'
import type { HeadSlots } from './chats/room-head-slots.ts'
import { DirectViewerSheet, ViewerSheet } from './chats/ViewerSheet.tsx'
import { DirectChat } from './direct/DirectChat.tsx'
import { RemovedDirect } from './direct/RemovedDirect.tsx'
import { BoldTeamRoom } from './room/BoldTeamRoom.tsx'

export function BoldRoomChatColumn({
  directMode,
  directId,
  directAgent,
  agents,
  agentsPending,
  phone,
  sheet,
  covered,
  hidden,
  head,
  viewerOpen,
  currentJob,
  onChatInfo,
  onOpenElsewhere,
  onOpenThread,
  onShowGraph,
  onCloseViewer,
}: {
  directMode: boolean
  /** The agent the address names, on the team or not. */
  directId: string | null
  directAgent: AgentSummary | undefined
  agents: AgentSummary[]
  agentsPending: boolean
  phone: boolean
  /** The side panel is a sheet, at any width: the viewer then opens over it, not under it in the column. */
  sheet: boolean
  /** The side sheet lies over the conversation. */
  covered: boolean
  /** Full screen: the column stays mounted, so drafts, half-made decisions and the scroll place survive. */
  hidden: boolean
  head: HeadSlots
  viewerOpen: boolean
  currentJob: Job | undefined
  onChatInfo: () => void
  onOpenElsewhere: (session: OutsideSession) => void
  onOpenThread: (jobId: string | null) => void
  onShowGraph: (jobId: string) => void
  onCloseViewer: () => void
}) {
  // Over a sheet the viewer sits after the section, not inside it: the section is inert while the sheet is open (review P1).
  return (
    <>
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
        {viewerOpen &&
          !sheet &&
          (directMode ? (
            directAgent && (
              <DirectViewerSheet agents={agents} agentId={directAgent.id} phone={false} />
            )
          ) : (
            <ViewerSheet agents={agents} phone={false} fallbackJob={currentJob} />
          ))}
      </section>
      {viewerOpen &&
        sheet &&
        (directMode ? (
          directAgent && (
            <DirectViewerSheet
              agents={agents}
              agentId={directAgent.id}
              phone
              onBackToChat={onCloseViewer}
            />
          )
        ) : (
          <ViewerSheet
            agents={agents}
            phone
            fallbackJob={currentJob}
            onBackToChat={onCloseViewer}
          />
        ))}
    </>
  )
}
