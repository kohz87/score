import type { OutsideSession } from '@score/contract'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useLocation, useNavigate, useOutletContext, useSearchParams } from 'react-router'
import { useStream, useStreamQuery } from '../data/query-client.ts'
import { useMediaQuery } from '../data/use-media.ts'
import { onTeam } from './bold-agents.ts'
import { agentsQuery } from '../routes/chat/queries.ts'
import type { BoldSheetState } from './bold-ui.ts'
import { BoldRoomChatColumn } from './BoldRoomChatColumn.tsx'
import { BoldRoomSidePanel } from './BoldRoomSidePanel.tsx'
import { NeedsCover } from './room/needs-slots.tsx'
import { PanelResizer } from './chats/PanelResizer.tsx'
import type { PanelTab } from './chats/PanelTabs.tsx'
import { PANEL_MIN, type PanelMode } from './chats/panel-model.ts'
import { usePanel } from './chats/use-panel.ts'
import { forgetBroughtOutsideSessions } from './room/BoldElsewhere.tsx'
import { roomJobsQuery } from './room/room-queries.ts'
import { dropFile } from './chats/files-model.ts'
import { ChatList } from './chats/ChatList.tsx'
import { currentTopic } from './chats/chat-model.ts'
import { useChatLists, useOpenGroup } from './chats/chat-queries.ts'
import { useRoomLinks } from './chats/use-room-links.ts'
import { useOpenFile } from './chats/use-open-file.ts'
import { useRoomSheet } from './chats/use-room-sheet.ts'
import { useChatPicker } from './chats/use-chat-picker.tsx'
import { NO_LIST, PHONE, SHEET } from './bold-shell-model.ts'
import { isEveryoneRoom } from './room/room-model.ts'
import { ResultsPlaceContext } from './work-status/work-place.ts'

/** The room column and the switchable side panel (PLAN 11.3), with the one-to-one as its agent mode (11.7). */
export function BoldRoom() {
  const agentsState = useStreamQuery(agentsQuery)
  const agents = agentsState.data ?? []
  // Three widths (bold-shell-model): the phone's job-at-a-time layout, the side panel always a sheet, and no chat list.
  const phone = useMediaQuery(PHONE)
  const narrow = useMediaQuery(SHEET)
  const noList = useMediaQuery(NO_LIST)
  const { sheetOpen, setSheetOpen } = useOutletContext<BoldSheetState>()
  const location = useLocation()
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const gridRef = useRef<HTMLDivElement>(null)
  const panel = usePanel({ narrow, noList, gridRef, setSheetOpen })
  const { sheet, tab, setTab, show } = panel
  const chatLists = useChatLists()
  const [elsewhere, setElsewhere] = useState<OutsideSession | null>(null)
  const [deletedNotice, setDeletedNotice] = useState<string | null>(null)
  const workRequest = params.get('work')
  const stream = useStream()
  const phoneOpenRef = useRef<HTMLButtonElement>(null)
  const openFile = useOpenFile({
    shown: tab === 'file',
    asks: panel.fileAsks,
    sheet,
    setSheetOpen,
    setMode: panel.setMode,
    opener: phoneOpenRef,
  })
  const { sideRef, phoneCloseRef, openSheet, closeSheet } = useRoomSheet(
    sheet,
    sheetOpen,
    setSheetOpen,
    openFile.stepBack,
    phoneOpenRef,
  )

  const [cover, setCover] = useState<HTMLElement | null>(null)

  const directId = params.get('with')
  const directAgent = directId
    ? agents.find((item) => item.id === directId && onTeam(item))
    : undefined
  const directMode = directId !== null
  const chatId = params.get('chat')
  const openGroup = useOpenGroup(params.get('room'))
  const openGroupJobs = useStreamQuery(
    useMemo(() => roomJobsQuery(openGroup?.id ?? null), [openGroup?.id]),
  ).data
  const everyoneOpen = openGroup !== null && isEveryoneRoom(openGroup)
  // 3.23.0: the Graph tab belongs to the current topic when it holds a run.
  const currentJob = currentTopic(openGroupJobs ?? [], params.get('job'))
  const graphJob =
    !directMode && currentJob?.recipe && !currentJob.isDefault ? currentJob : undefined
  const shownMode = tab === 'graph' && !graphJob ? 'info' : tab
  // Moving to a topic without a run puts the panel back on Info, so Graph never comes back by itself on a later topic.
  const [seenTopic, setSeenTopic] = useState<string | undefined>(undefined)
  if (currentJob?.id !== seenTopic) {
    setSeenTopic(currentJob?.id)
    if (currentJob && !graphJob && tab === 'graph') setTab('info')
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
        next.delete('of')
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

  const showInfoTab = useCallback(() => {
    setTab('info')
    show()
  }, [setTab, show])
  const topicsLanding = useRoomLinks({
    chatLists,
    directMode,
    phone: sheet,
    showInfoTab,
    setSheetOpen,
  })

  const openElsewhere = (session: OutsideSession) => {
    setElsewhere(session)
    setTab('elsewhere')
    show()
    const next = withoutDirect(new URLSearchParams(params))
    dropFile(next)
    setParams(next, { replace: true })
    openSheet()
    if (!sheet)
      requestAnimationFrame(() =>
        sideRef.current?.querySelector<HTMLElement>('.bold-elsewhere h2')?.focus(),
      )
  }
  const broughtIntoJob = (jobId: string) => {
    setTab('info')
    setSheetOpen(false)
    void navigate(`/b?job=${encodeURIComponent(jobId)}`)
    if (sheet) requestAnimationFrame(() => phoneOpenRef.current?.focus())
  }
  const openThread = (jobId: string | null) => {
    // The chat is the thread now: a thread link makes that topic current and scrolls to it.
    const next = withoutDirect(new URLSearchParams(params))
    if (jobId) next.set('job', jobId)
    else next.delete('job')
    dropFile(next)
    setParams(next, { replace: true })
  }

  const showGraph = (jobId: string) => {
    const next = withoutDirect(new URLSearchParams(params))
    next.set('job', jobId)
    next.delete('message')
    next.delete('jobs')
    dropFile(next)
    // Not `?work=graph`: the tab is state, and the same address keeps working when the person picks Info again.
    setTab('graph')
    show()
    setParams(next, { replace: true })
    openSheet()
  }

  // A phone's `?work=graph` (a run's link, `?run=`) opens the side sheet on its Graph tab once the topic's run is known.
  const graphJobId = graphJob?.id
  useEffect(() => {
    if (sheet && workRequest === 'graph' && graphJobId) setSheetOpen(true)
  }, [sheet, workRequest, graphJobId, setSheetOpen])

  const showInfo = () => {
    showInfoTab()
    openSheet()
  }
  const focusSoon = (find: () => HTMLElement | null | undefined) =>
    requestAnimationFrame(() => find()?.focus())
  // Beside the chat the head has a button only while the panel is hidden; over it, one that opens the sheet.
  const headPanel = sheet
    ? {
        label: 'Results',
        expanded: sheetOpen,
        onOpen: () => {
          setTab('results')
          openSheet()
        },
        ref: phoneOpenRef,
      }
    : panel.hidden
      ? {
          label: 'Show panel',
          expanded: false,
          onOpen: () => {
            panel.setMode('open')
            focusSoon(() =>
              sideRef.current?.querySelector<HTMLElement>('[role="tab"][tabindex="0"]'),
            )
          },
          ref: phoneOpenRef,
        }
      : null
  const picker = useChatPicker(chatLists, selectedChat, noList)
  const head = {
    picker,
    newRoomInMenu: noList,
    panel: headPanel,
  }

  // Hiding the panel leaves focus on the way back to it.
  const setMode = (next: PanelMode) => {
    panel.setMode(next)
    if (next === 'hidden') focusSoon(() => phoneOpenRef.current)
  }
  // Over the chat or full screen the panel holds the waiting cards. An open file needs that room: the cards stay in the
  // conversation then, and the file's bar counts them and leads back.
  const over = (sheet && sheetOpen) || panel.full
  const results = sheet || panel.hidden ? 'away' : shownMode === 'results' ? 'seen' : 'behind'

  return (
    <div
      ref={gridRef}
      className={`roomgrid bold-chats${panel.full ? ' bold-panel-full' : ''}${sheet ? ' bold-panel-over' : ''}`}
    >
      {!noList && (
        <ChatList
          lists={chatLists}
          ready={chatLists.ready}
          selected={selectedChat}
          hidden={panel.full}
          covered={sheet && sheetOpen}
        />
      )}
      {deletedNotice && (
        <p className="bold-job-lifecycle-notice" data-protected="block" role="status">
          {deletedNotice}
        </p>
      )}
      <NeedsCover element={over && shownMode !== 'file' ? cover : null}>
        <ResultsPlaceContext value={results}>
          <BoldRoomChatColumn
            directMode={directMode}
            directId={directId}
            directAgent={directAgent}
            agents={agents}
            agentsPending={agentsState.status === 'pending'}
            phone={phone}
            covered={sheet && sheetOpen}
            hidden={panel.full}
            head={head}
            onChatInfo={showInfo}
            onOpenElsewhere={openElsewhere}
            onOpenThread={openThread}
            onShowGraph={showGraph}
          />
        </ResultsPlaceContext>
      </NeedsCover>

      {!sheet && !panel.hidden && (
        <PanelResizer
          width={panel.width}
          min={PANEL_MIN}
          max={panel.max}
          hidden={panel.full}
          onWidth={panel.setWidth}
          onReset={panel.reset}
          onKey={panel.onKey}
          rightEdge={panel.rightEdge}
        />
      )}
      <BoldRoomSidePanel
        directMode={directMode}
        directAgent={directAgent}
        agents={agents}
        chatId={chatId}
        phone={phone}
        sheet={sheet}
        sheetOpen={sheetOpen}
        mode={panel.mode}
        width={sheet || panel.full ? null : panel.width}
        sideRef={sideRef}
        phoneCloseRef={phoneCloseRef}
        needsRef={setCover}
        shownMode={shownMode}
        listTab={panel.listTab}
        elsewhereAgent={elsewhereAgent}
        label={label}
        graphJob={graphJob}
        currentJob={currentJob}
        openGroup={openGroup}
        openGroupJobs={openGroupJobs}
        everyoneOpen={everyoneOpen}
        topicsLanding={topicsLanding}
        elsewhere={elsewhere}
        onPick={(next: PanelTab) => setTab(next)}
        onMode={setMode}
        file={
          openFile.open
            ? {
                work: workRequest,
                name: params.get('file'),
                jobId: params.get('of') ?? params.get('job'),
                over,
                onBack: openFile.toList,
                onCards: openFile.toCards,
              }
            : null
        }
        onCloseSheet={openFile.open ? openFile.closeWithSheet : closeSheet}
        onNavigate={() => setSheetOpen(false)}
        onBroughtIntoJob={broughtIntoJob}
      />
    </div>
  )
}
