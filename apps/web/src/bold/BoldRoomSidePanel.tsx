import type { AgentSummary, Job, OutsideSession, Room } from '@score/contract'
import { useMemo, useState, type ReactNode, type RefObject } from 'react'
import { useNavigate } from 'react-router'
import { useStreamQuery } from '../data/query-client.ts'
import { AgentGlyph } from '../components/AgentGlyph.tsx'
import { ChatOfFile } from './apps/save-source.ts'
import { agentMood } from './bold-agents.ts'
import { boldRoomLink } from './bold-links.ts'
import type { SideMode } from './bold-room-types.ts'
import { ChatActivity, StepCount, type ChatSource } from './chats/ChatSteps.tsx'
import { useChatResults } from './chats/chat-results-queries.ts'
import { ChatInfo } from './chats/ChatInfo.tsx'
import type { PanelMode } from './chats/panel-model.ts'
import { PanelResults } from './chats/PanelResults.tsx'
import { PanelTabs, type PanelTab } from './chats/PanelTabs.tsx'
import { WaitingCue } from './chats/WaitingCue.tsx'
import { TopicGraph } from './chats/TopicGraph.tsx'
import { DirectInfo } from './direct/DirectInfo.tsx'
import { currentChat } from './direct/direct-model.ts'
import { directChatsQuery } from './direct/direct-queries.ts'
import { GoalPanel } from './goal/GoalPanel.tsx'
import { RoomAgents, RoomGoalPanel } from './goal/RoomGoalPanel.tsx'
import { useGoalChat } from './goal/use-room-goal.tsx'
import { goalCommands } from './direct/use-direct-topic-commands.ts'
import { FilesPanel } from './files/FilesPanel.tsx'
import { useFilesPlace } from './files/files-state.ts'
import { PanelFile } from './PanelFile.tsx'
import { BoldElsewhere } from './room/BoldElsewhere.tsx'
import { RunningOver } from './running/RunningOver.tsx'
import { mayRun } from './running/running-queries.ts'
import { RunningWindow } from './running/RunningWindow.tsx'
import { goToRequest, isHere } from './work-status/go-to-request.ts'
import type { Asked } from './work-status/work-model.ts'
import { showSteps } from './work-status/work-place.ts'
import { StatusCard } from './work-status/StatusCard.tsx'
import { StepsWindow } from './work-status/StepsWindow.tsx'
import { WorkingAgents } from './work-status/WorkingAgents.tsx'
import { useChatOpened } from './work-status/work-queries.ts'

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
  /** The list the open file goes back to. */
  listTab: 'results' | 'files'
  elsewhereAgent: AgentSummary | undefined
  label: string
  graphJob: Job | undefined
  currentJob: Job | undefined
  openGroup: Room | null
  openGroupJobs: Job[] | undefined
  everyoneOpen: boolean
  topicsLanding: number
  elsewhere: OutsideSession | null
  /** The file the address opens, which has a tab of its own while it is open. */
  file: {
    work: string | null
    name: string | null
    jobId: string | null
    /** The panel lies over the chat, or fills the screen. */
    over: boolean
    onBack: () => void
    onCards: () => void
  } | null
  onPick: (tab: PanelTab) => void
  onMode: (mode: PanelMode) => void
  onCloseSheet: () => void
  onNavigate: () => void
  onBroughtIntoJob: (jobId: string) => void
}

/** What Results and Activity read: the chat's messages, its current job and its agents. */
type Chat = {
  source: ChatSource | null
  roomId: string | null
  jobId: string | null
  agentIds: string[]
  members: AgentSummary[]
}

export function BoldRoomSidePanel(props: Props) {
  const { directMode, directAgent, openGroup, openGroupJobs, currentJob, agents } = props
  if (directMode && directAgent) return <DirectPanel {...props} agent={directAgent} />
  const chat: Chat =
    directMode || !openGroup
      ? { source: null, roomId: null, jobId: null, agentIds: [], members: [] }
      : {
          source: openGroupJobs
            ? {
                roomId: openGroup.id,
                defaultJobId: openGroupJobs.find((job) => job.isDefault)?.id ?? null,
              }
            : null,
          roomId: openGroup.id,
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
    roomId: roomId ?? null,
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
  listTab,
  elsewhereAgent,
  label,
  graphJob,
  openGroup,
  openGroupJobs,
  everyoneOpen,
  topicsLanding,
  elsewhere,
  file,
  onPick,
  onMode,
  onCloseSheet,
  onNavigate,
  onBroughtIntoJob,
}: Props & { chat: Chat }) {
  const [steps, setSteps] = useState(0)
  const hidden = mode === 'hidden' && !sheet
  // What can be seen reads; a closed sheet or a hidden panel reads no files.
  const visible = !hidden && (!sheet || sheetOpen)
  const memberIds = chat.members.map((agent) => agent.id)
  const lists = shownMode === 'results' || shownMode === 'files' || shownMode === 'file'
  const results = useChatResults(chat.roomId, visible && lists, memberIds)
  const place = useFilesPlace(chat.roomId)
  const tabs: { id: PanelTab; label: string; count?: number }[] = [
    { id: 'results', label: 'Results' },
    { id: 'files', label: 'Files' },
    {
      id: 'activity',
      label: 'Activity',
      ...(chat.source && steps > 0 ? { count: steps } : {}),
    },
    { id: 'info', label: 'Info' },
    ...(graphJob ? [{ id: 'graph' as const, label: 'Graph' }] : []),
    ...(file ? [{ id: 'file' as const, label: file.work === 'screen' ? 'Screen' : 'File' }] : []),
  ]
  const chatOfFile = useMemo(() => (chat.roomId ? { roomId: chat.roomId } : null), [chat.roomId])
  const opened = file && (
    <ChatOfFile value={chatOfFile}>
      <PanelFile
        jobId={file.jobId ?? chat.jobId}
        work={file.work}
        file={file.name}
        agents={agents}
        agentIds={chat.agentIds}
        visible={visible}
        onBack={file.onBack}
        list={listTab}
        cue={file.over ? <WaitingCue onBack={file.onCards} /> : null}
      />
    </ChatOfFile>
  )
  const inRoom = { jobId: chat.jobId, members: chat.members, agents, onNavigate }
  const at = { roomId: chat.roomId, jobId: chat.jobId, members: chat.members }
  // Which chat it is is known with the chats: reading the work before would show a card that goes and comes again.
  const knownRoom = chat.source ? chat.roomId : null
  useChatOpened(knownRoom, chat.jobId)
  // The work of the goal that Results shows, also when that is another chat of the room. Only coding programs keep lists.
  const workJob = useGoalChat(directMode ? null : chat.roomId, chat.jobId).jobId
  const workRoom = mayRun(directMode ? chat.members : agents) ? knownRoom : null
  const navigate = useNavigate()
  const work = {
    ...{ jobId: workJob, agents },
    onAnswer: (asked: Asked) => {
      showSteps(false)
      if (sheet) onCloseSheet()
      else if (mode === 'full') onMode('open')
      // A goal’s agent asks in the room where it works.
      if (asked.roomId !== chat.roomId && !isHere(asked)) void navigate(boldRoomLink(asked.roomId))
      goToRequest(asked)
    },
  }
  // Full screen has room for the tree and the file side by side.
  const beside = mode === 'full' && !sheet
  let body: ReactNode = null
  if (shownMode === 'results')
    body = (
      <PanelResults
        work={<StatusCard {...work} roomId={visible ? workRoom : null} />}
        goal={
          directAgent && visible && chat.roomId && goalCommands(directAgent).length > 0 ? (
            <GoalPanel roomId={chat.roomId} jobId={chat.jobId} />
          ) : !directMode && openGroup && visible ? (
            <RoomGoalPanel room={openGroup} jobId={chat.jobId} />
          ) : null
        }
        jobId={chat.jobId}
        chat={results}
        agentIds={chat.agentIds}
        agents={agents}
        members={chat.members}
        inChat={
          !visible
            ? null
            : directMode
              ? workRoom && <WorkingAgents {...at} roomId={workRoom} onNavigate={onNavigate} />
              : openGroup && <RoomAgents room={openGroup} {...inRoom} />
        }
        visible={visible}
        onNavigate={onNavigate}
        onFiles={() => {
          place.change({ scope: 'chat', filter: '', current: null, scroll: 0 })
          onPick('files')
        }}
      />
    )
  else if (shownMode === 'activity')
    body = chat.source ? (
      visible && (
        <ChatActivity source={chat.source} agents={agents} onCount={setSteps}>
          <RunningOver {...at} visible={visible} />
        </ChatActivity>
      )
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
  else if (shownMode === 'files' || (shownMode === 'file' && file && beside && listTab === 'files'))
    body = (
      <FilesPanel
        results={results}
        jobId={chat.jobId}
        agents={agents}
        members={chat.members}
        visible={visible}
        place={place}
        beside={beside}
        file={opened}
      />
    )
  else if (shownMode === 'file' && file) body = opened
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
    <>
      <StepsWindow {...work} roomId={workRoom} />
      <RunningWindow roomId={chat.roomId} jobId={chat.jobId} agents={agents} />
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
            onKeyDown={(event) => {
              // Beside the chat Escape in the file goes back to the list; a sheet and full screen have their own.
              if (event.key !== 'Escape' || event.defaultPrevented) return
              if (shownMode !== 'file' || !file || file.over) return
              event.preventDefault()
              file.onBack()
            }}
          >
            {body}
          </div>
          {/* Activity counts its own rows; a panel out of sight counts nothing. */}
          {chat.source && visible && shownMode !== 'activity' && (
            <StepCount source={chat.source} onCount={setSteps} />
          )}
        </aside>
      </div>
    </>
  )
}
