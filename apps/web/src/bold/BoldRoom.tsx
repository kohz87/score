import type { OutsideSession } from '@score/contract'
import { useEffect, useMemo, useState } from 'react'
import { useLocation, useNavigate, useOutletContext, useSearchParams } from 'react-router'
import { useStream, useStreamQuery } from '../data/query-client.ts'
import { useMediaQuery } from '../data/use-media.ts'
import { agentsQuery } from '../routes/chat/queries.ts'
import type { BoldSheetState } from './bold-ui.ts'
import { BoldRoomChatColumn } from './BoldRoomChatColumn.tsx'
import { BoldRoomSidePanel } from './BoldRoomSidePanel.tsx'
import type { SideMode } from './bold-room-types.ts'
import { forgetBroughtOutsideSessions } from './room/BoldElsewhere.tsx'
import { roomJobsQuery } from './room/room-queries.ts'
import { isViewerWork } from './chats/files-model.ts'
import { ChatList } from './chats/ChatList.tsx'
import { currentTopic } from './chats/chat-model.ts'
import { useChatLists, useOpenGroup } from './chats/chat-queries.ts'
import { useRoomLinks } from './chats/use-room-links.ts'
import { useRoomSheet } from './chats/use-room-sheet.ts'
import { useChatPicker } from './chats/use-chat-picker.tsx'
import { NO_LIST, PHONE, SHEET } from './bold-shell-model.ts'
import { isEveryoneRoom } from './room/room-model.ts'

/** The room column and the switchable side panel (PLAN 11.3), with the one-to-one as its agent mode (11.7). */
export function BoldRoom() {
  const agentsState = useStreamQuery(agentsQuery)
  const agents = agentsState.data ?? []
  // Three widths (bold-shell-model): the phone's job-at-a-time layout, the side panel as a sheet, and no chat list.
  const phone = useMediaQuery(PHONE)
  const sheet = useMediaQuery(SHEET)
  const noList = useMediaQuery(NO_LIST)
  const { sheetOpen, setSheetOpen } = useOutletContext<BoldSheetState>()
  const location = useLocation()
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const [mode, setMode] = useState<SideMode>('info')
  // 3.21.0: Chat info opens and closes the side panel.
  const [panelShut, setPanelShut] = useState(false)
  const chatLists = useChatLists()
  const [elsewhere, setElsewhere] = useState<OutsideSession | null>(null)
  const [deletedNotice, setDeletedNotice] = useState<string | null>(null)
  // 3.25.0: Results folded into Info. `?work=results` opens Info at Files and results; a Workbench address (`?work=draft`,
  // `code`, `screen`, `workbench`) opens the viewer sheet on that item; `?work=graph` opens the Graph tab. No old link
  // lands on a dead tab.
  const workRequest = params.get('work')
  const [seenWorkRequest, setSeenWorkRequest] = useState<string | null>(null)
  if (workRequest !== seenWorkRequest) {
    setSeenWorkRequest(workRequest)
    if (workRequest) {
      setMode(workRequest === 'graph' ? 'graph' : 'info')
      setPanelShut(false)
    }
  }
  const stream = useStream()
  const { sideRef, phoneOpenRef, phoneCloseRef, openSheet, closeSheet } = useRoomSheet(
    sheet,
    sheetOpen,
    setSheetOpen,
  )

  const directId = params.get('with')
  const directAgent = directId ? agents.find((item) => item.id === directId) : undefined
  const directMode = directId !== null
  const chatId = params.get('chat')
  const viewerOpen = isViewerWork(workRequest)
  const openGroup = useOpenGroup(params.get('room'))
  const openGroupJobs = useStreamQuery(
    useMemo(() => roomJobsQuery(openGroup?.id ?? null), [openGroup?.id]),
  ).data
  const everyoneOpen = openGroup !== null && isEveryoneRoom(openGroup)
  // 3.23.0: the Graph tab belongs to the current topic when it holds a run.
  const currentJob = currentTopic(openGroupJobs ?? [], params.get('job'))
  const graphJob =
    !directMode && currentJob?.recipe && !currentJob.isDefault ? currentJob : undefined
  const shownMode: SideMode = mode === 'graph' && !graphJob ? 'info' : mode
  // Moving to a topic without a run puts the panel back on Info, so Graph never comes back by itself on a later topic.
  const [seenTopic, setSeenTopic] = useState<string | undefined>(undefined)
  if (currentJob?.id !== seenTopic) {
    setSeenTopic(currentJob?.id)
    if (currentJob && !graphJob && mode === 'graph') setMode('info')
  }
  const panelClosed = !sheet && panelShut
  // A one-to-one is a chat: its side panel is the chat's Info.
  const infoShown = !panelClosed && (shownMode === 'info' || directMode)
  const graphShown = !panelClosed && shownMode === 'graph'
  // Info's Files and results reads only while it can be seen (not a closed phone sheet or a shut panel).
  const filesVisible = !panelClosed && (!sheet || sheetOpen)
  const toggleInfo = () => {
    if (infoShown) {
      setPanelShut(true)
      return
    }
    setMode('info')
    setPanelShut(false)
  }
  const selectedChat = directMode
    ? `direct:${directId}`
    : openGroup
      ? `group:${openGroup.id}`
      : null
  const label =
    shownMode === 'elsewhere'
      ? `${elsewhere?.agentId ?? 'Elsewhere'} · ${elsewhere?.sourceLabel ?? ''}`.trim()
      : 'Info'
  const elsewhereAgent = elsewhere
    ? agents.find((item) => item.id === elsewhere.agentId)
    : undefined

  useEffect(() => () => forgetBroughtOutsideSessions(), [])

  useEffect(
    () =>
      stream.subscribe((event) => {
        if (event.type !== 'job.deleted') return
        if (params.get('job') !== event.data.id) return
        const next = new URLSearchParams(params)
        next.delete('job')
        next.delete('message')
        next.delete('work')
        next.delete('file')
        if (sheet) setSheetOpen(false)
        // Same history state as the team room's own handler, so whichever runs last leaves the same entry.
        setParams(next, { replace: true, state: location.state })
        setDeletedNotice('That job was deleted.')
      }),
    [location.state, params, sheet, setParams, setSheetOpen, stream],
  )

  useEffect(() => {
    if (!deletedNotice) return
    const timer = setTimeout(() => setDeletedNotice(null), 5_000)
    return () => clearTimeout(timer)
  }, [deletedNotice])

  const withoutDirect = (next: URLSearchParams) => {
    next.delete('with')
    next.delete('chat')
    next.delete('ref')
    next.delete('run')
    return next
  }

  const choose = (next: SideMode) => {
    setMode(next)
    setPanelShut(false)
    setParams(withoutDirect(new URLSearchParams(params)), { replace: true })
  }

  const topicsLanding = useRoomLinks({
    chatLists,
    directMode,
    phone: sheet,
    setMode,
    setPanelShut,
    setSheetOpen,
  })

  const openElsewhere = (session: OutsideSession) => {
    setElsewhere(session)
    setMode('elsewhere')
    setPanelShut(false)
    setParams(withoutDirect(new URLSearchParams(params)), { replace: true })
    openSheet()
    if (!sheet)
      requestAnimationFrame(() =>
        sideRef.current?.querySelector<HTMLElement>('.bold-elsewhere h2')?.focus(),
      )
  }
  const broughtIntoJob = (jobId: string) => {
    setMode('info')
    setSheetOpen(false)
    void navigate(`/b?job=${encodeURIComponent(jobId)}`)
    if (sheet) requestAnimationFrame(() => phoneOpenRef.current?.focus())
  }
  const openThread = (jobId: string | null) => {
    // The chat is the thread now: a thread link makes that topic current and scrolls to it.
    const next = withoutDirect(new URLSearchParams(params))
    if (jobId) next.set('job', jobId)
    else next.delete('job')
    setParams(next, { replace: true })
  }

  const showGraph = (jobId: string) => {
    const next = withoutDirect(new URLSearchParams(params))
    next.set('job', jobId)
    next.delete('message')
    next.delete('jobs')
    // Not `?work=graph`: the tab is state, and the same address keeps working when the person picks Info again.
    setMode('graph')
    setPanelShut(false)
    setParams(next, { replace: true })
    openSheet()
  }

  // A phone's `?work=graph` (a run's link, `?run=`) opens the side sheet on its Graph tab once the topic's run is known.
  const graphJobId = graphJob?.id
  useEffect(() => {
    if (sheet && workRequest === 'graph' && graphJobId) setSheetOpen(true)
  }, [sheet, workRequest, graphJobId, setSheetOpen])

  const showInfo = () => {
    setMode('info')
    setPanelShut(false)
    openSheet()
  }
  const picker = useChatPicker(chatLists, selectedChat, noList)
  const head = {
    picker,
    newRoomInMenu: noList,
    panel: {
      label: 'Chat info',
      expanded: sheet ? sheetOpen : infoShown,
      // Over a sheet the button only opens; beside the chat it opens and closes.
      onOpen: sheet ? showInfo : toggleInfo,
      ref: phoneOpenRef,
    },
  }

  return (
    <div
      className={`roomgrid bold-chats${panelClosed ? ' bold-panel-shut' : ''}${infoShown || graphShown ? ' bold-info-open' : ' bold-wide-panel'}${graphShown ? ' bold-graph-open' : ''}`}
    >
      {!noList && <ChatList lists={chatLists} ready={chatLists.ready} selected={selectedChat} />}
      {deletedNotice && (
        <p className="bold-job-lifecycle-notice" data-protected="block" role="status">
          {deletedNotice}
        </p>
      )}
      <BoldRoomChatColumn
        directMode={directMode}
        directAgent={directAgent}
        agents={agents}
        agentsPending={agentsState.status === 'pending'}
        phone={phone}
        covered={sheet && sheetOpen}
        head={head}
        viewerOpen={viewerOpen}
        currentJob={currentJob}
        onChatInfo={() => {
          setPanelShut(false)
          openSheet()
        }}
        onOpenElsewhere={openElsewhere}
        onOpenThread={openThread}
        onShowGraph={showGraph}
        onCloseViewer={() => setSheetOpen(false)}
      />

      <BoldRoomSidePanel
        directMode={directMode}
        directAgent={directAgent}
        agents={agents}
        chatId={chatId}
        phone={phone}
        sheet={sheet}
        sheetOpen={sheetOpen}
        panelClosed={panelClosed}
        sideRef={sideRef}
        phoneCloseRef={phoneCloseRef}
        shownMode={shownMode}
        elsewhereAgent={elsewhereAgent}
        label={label}
        graphJob={graphJob}
        filesVisible={filesVisible}
        openGroup={openGroup}
        openGroupJobs={openGroupJobs}
        everyoneOpen={everyoneOpen}
        topicsLanding={topicsLanding}
        elsewhere={elsewhere}
        onChoose={choose}
        onCloseSheet={closeSheet}
        onNavigate={() => setSheetOpen(false)}
        onBroughtIntoJob={broughtIntoJob}
      />
    </div>
  )
}
