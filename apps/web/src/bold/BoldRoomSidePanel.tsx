import type { AgentSummary, Job, OutsideSession, Room } from '@score/contract'
import { useMemo, useState, type ReactNode, type RefObject } from 'react'
import { useStreamQuery } from '../data/query-client.ts'
import { AgentGlyph } from '../components/AgentGlyph.tsx'
import { agentMood } from './bold-agents.ts'
import type { SideMode } from './bold-room-types.ts'
import { ChatActivity, StepCount, type ChatSource } from './chats/ChatSteps.tsx'
import { ChatInfo } from './chats/ChatInfo.tsx'
import type { PanelMode } from './chats/panel-model.ts'
import { PanelResults } from './chats/PanelResults.tsx'
import { PanelTabs, type PanelTab } from './chats/PanelTabs.tsx'
import { TopicGraph } from './chats/TopicGraph.tsx'
import { DirectInfo } from './direct/DirectInfo.tsx'
import { currentChat } from './direct/direct-model.ts'
import { directChatsQuery } from './direct/direct-queries.ts'
import { BoldElsewhere } from './room/BoldElsewhere.tsx'

type Props = {
  directMode: boolean
  directAgent: AgentSummary | undefined
  agents: AgentSummary[]
  chatId: string | null
  /** Chat info offers Start a job here on a phone. */
  phone: boolean
  /** The panel is a sheet over the chat. */
  sheet: boolean
  sheetOpen: boolean
  mode: PanelMode
  /** The person's width in px; null while the panel is a sheet or full screen, where the layout sets it. */
  width: number | null
  sideRef: RefObject<HTMLElement | null>
  phoneCloseRef: RefObject<HTMLButtonElement | null>
  /** The place for the waiting cards while the panel lies over the chat or fills the screen. */
  needsRef: (element: HTMLElement | null) => void
  shownMode: SideMode
  elsewhereAgent: AgentSummary | undefined
  label: string
  graphJob: Job | undefined
  currentJob: Job | undefined
  openGroup: Room | null
  openGroupJobs: Job[] | undefined
  everyoneOpen: boolean
  topicsLanding: number
  elsewhere: OutsideSession | null
  onPick: (tab: PanelTab) => void
  onMode: (mode: PanelMode) => void
  onOpenRow: () => void
  onCloseSheet: () => void
  onNavigate: () => void
  onBroughtIntoJob: (jobId: string) => void
}

/** What Results and Activity read: the chat's messages, its current job and its agents. */
type Chat = {
  source: ChatSource | null
  jobId: string | null
  agentIds: string[]
  members: AgentSummary[]
}

export function BoldRoomSidePanel(props: Props) {
  const { directMode, directAgent, openGroup, openGroupJobs, currentJob, agents } = props
  if (directMode && directAgent) return <DirectPanel {...props} agent={directAgent} />
  const chat: Chat =
    directMode || !openGroup
      ? { source: null, jobId: null, agentIds: [], members: [] }
      : {
          source: openGroupJobs
            ? {
                roomId: openGroup.id,
                defaultJobId: openGroupJobs.find((job) => job.isDefault)?.id ?? null,
              }
            : null,
          jobId: currentJob?.id ?? null,
          agentIds: currentJob
            ? [
                ...(currentJob.holderAgentId ? [currentJob.holderAgentId] : []),
                ...currentJob.activeAgents,
              ]
            : [],
          members: openGroup.members.flatMap((id) => agents.filter((agent) => agent.id === id)),
        }
  return <PanelFrame {...props} chat={chat} />
}

function DirectPanel({ agent, ...props }: Props & { agent: AgentSummary }) {
  const definition = useMemo(() => directChatsQuery(agent.id), [agent.id])
  const data = useStreamQuery(definition).data
  const chats = data?.chats ?? []
  const roomId = data?.room?.id
  const chat: Chat = {
    source: roomId
      ? { roomId, defaultJobId: chats.find((item) => item.isDefault)?.id ?? null }
      : null,
    jobId: currentChat(chats, props.chatId).current?.id ?? null,
    agentIds: [agent.id],
    members: [agent],
  }
  return <PanelFrame {...props} chat={chat} />
}

function PanelFrame({
  chat,
  directMode,
  directAgent,
  agents,
  chatId,
  phone,
  sheet,
  sheetOpen,
  mode,
  width,
  sideRef,
  phoneCloseRef,
  needsRef,
  shownMode,
  elsewhereAgent,
  label,
  graphJob,
  openGroup,
  openGroupJobs,
  everyoneOpen,
  topicsLanding,
  elsewhere,
  onPick,
  onMode,
  onOpenRow,
  onCloseSheet,
  onNavigate,
  onBroughtIntoJob,
}: Props & { chat: Chat }) {
  const [steps, setSteps] = useState(0)
  const hidden = mode === 'hidden' && !sheet
  // What can be seen reads; a closed sheet or a hidden panel reads no files.
  const visible = !hidden && (!sheet || sheetOpen)
  const tabs: { id: PanelTab; label: string; count?: number }[] = [
    { id: 'results', label: 'Results' },
    {
      id: 'activity',
      label: 'Activity',
      ...(chat.source && steps > 0 ? { count: steps } : {}),
    },
    { id: 'info', label: 'Info' },
    ...(graphJob ? [{ id: 'graph' as const, label: 'Graph' }] : []),
  ]
  let body: ReactNode = null
  if (shownMode === 'results')
    body = (
      <PanelResults
        jobId={chat.jobId}
        agentIds={chat.agentIds}
        agents={agents}
        members={chat.members}
        visible={visible}
        onNavigate={onNavigate}
        onOpenRow={onOpenRow}
      />
    )
  else if (shownMode === 'activity')
    body = chat.source ? (
      visible && <ChatActivity source={chat.source} agents={agents} onCount={setSteps} />
    ) : (
      <div className="sidebody">
        <p className="bold-chat-note">No steps yet.</p>
      </div>
    )
  else if (shownMode === 'info')
    body =
      directMode && directAgent ? (
        <DirectInfo agent={directAgent} agents={agents} chatId={chatId} onNavigate={onNavigate} />
      ) : (
        <ChatInfo
          room={directMode ? null : openGroup}
          agents={agents}
          jobs={directMode ? [] : (openGroupJobs ?? [])}
          everyone={!directMode && everyoneOpen}
          phone={phone}
          openTopics={topicsLanding}
          onNavigate={onNavigate}
        />
      )
  else if (shownMode === 'graph' && graphJob) body = <TopicGraph key={graphJob.id} job={graphJob} />
  else if (shownMode === 'elsewhere' && elsewhere)
    body = (
      <BoldElsewhere
        key={`${elsewhere.agentId}:${elsewhere.id}`}
        session={elsewhere}
        agents={agents}
        onBroughtIn={onBroughtIntoJob}
      />
    )
  const away = shownMode === 'elsewhere'

  return (
    <div
      className={`bold-sidecol${sheet && sheetOpen ? ' open' : ''}`}
      hidden={(sheet && !sheetOpen) || hidden}
      style={width === null ? undefined : { width }}
    >
      <aside
        className="side"
        id="bold-side-panel"
        ref={sideRef}
        aria-label="Side panel"
        aria-modal={sheet && sheetOpen ? true : undefined}
      >
        <PanelTabs
          tabs={tabs}
          active={away ? null : (shownMode as PanelTab)}
          onPick={onPick}
          mode={mode}
          sheet={sheet}
          onMode={onMode}
          onClose={onCloseSheet}
          closeRef={phoneCloseRef}
        />
        {away && elsewhereAgent && (
          <div className="sidehead">
            <span className="bold-elsewhere-label">
              <AgentGlyph
                agent={elsewhereAgent}
                size="sm"
                bare
                decorative
                mood={agentMood(elsewhereAgent)}
              />{' '}
              {label}
            </span>
          </div>
        )}
        <div className="bold-needs-slot bold-panel-needs" data-protected ref={needsRef} />
        <div
          className="bold-panel-body"
          id="bold-panel-body"
          role="tabpanel"
          aria-label={away ? label : undefined}
          aria-labelledby={away ? undefined : `bold-panel-tab-${shownMode}`}
        >
          {body}
        </div>
        {/* Activity counts its own rows; a panel out of sight counts nothing. */}
        {chat.source && visible && shownMode !== 'activity' && (
          <StepCount source={chat.source} onCount={setSteps} />
        )}
      </aside>
    </div>
  )
}
