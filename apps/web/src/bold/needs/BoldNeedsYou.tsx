import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { Link } from 'react-router'
import type { AgentSummary } from '@score/contract'
import { useStreamQuery } from '../../data/query-client.ts'
import { questionNeedsYou, questionsQuery } from '../../data/question-queries.ts'
import { agentsQuery, roomsQuery } from '../../routes/chat/queries.ts'
import { useMemoryWaiting } from '../../routes/knowledge/memory/memory-queries.ts'
import { useApprovals } from '../../routes/chat/approval-answers.ts'
import { boldRunLink } from '../bold-links.ts'
import { chatAddress } from '../chats/chat-model.ts'
import { useChatLists } from '../chats/chat-queries.ts'
import { RoomApprovals } from '../room/ApprovalRequests.tsx'
import { RoomExchanges } from '../room/ExchangeRequests.tsx'
import { PinsProvider, usePinRegistry } from '../room/PinCards.tsx'
import { OneAtATime } from '../room/one-at-a-time.tsx'
import { RoomReportBacks } from '../room/ReportBackRequests.tsx'
import { reportBackWaiting } from '../room/room-model.ts'
import { RoomFence } from '../room/RoomFenceCard.tsx'
import { RoomQuestions } from '../room/RoomQuestionRequests.tsx'
import { teamRoomsQuery } from '../room/room-queries.ts'
import { inSeveralGifts } from '../GiftTasks.tsx'
import { SeveralTasks } from '../SeveralTasks.tsx'
import { TaskRequests } from '../room/RoomTasks.tsx'
import { WaitsBehind } from '../room/WaitsBehind.tsx'
import { RunSafetyRequests } from '../room/RunSafetyRequests.tsx'
import { NeedsAsks, useCodeNeeds } from './NeedsAsks.tsx'
import { NeedsConnectors } from './NeedsConnectors.tsx'
import { NeedsGoals } from './NeedsGoals.tsx'
import { NeedsMemory } from './NeedsMemory.tsx'
import { NO_CHAT, type NeedsSection } from './needs-model.ts'
import { latestOf, sectionAt, useKeptOrder, useKeptRanks } from './needs-order.ts'
import { useNeedsAnnounce } from './use-needs-announce.ts'
import { useNeedsEverywhere, type NeedsEverywhere } from './use-needs-everywhere.ts'
import '../room/bold-room.css'
import './needs-page.css'

/** The place of what waits in Code among the chats. No room and no run has such an id. */
const CODE = 'code:'
const CONNECTORS = 'connectors:'
const GOALS = 'goals:'

/** A chat's name and address, from the list's own row; a room the list doesn't show keeps its room name. */
function useChatOf(teamId: string | null) {
  const lists = useChatLists()
  const rooms = useStreamQuery(roomsQuery).data
  const teamRooms = useStreamQuery(teamRoomsQuery).data ?? []
  return (roomId: string) => {
    const entry = [...lists.groups, ...lists.directs].find((item) => item.room?.id === roomId)
    if (entry) return { name: entry.name, to: chatAddress(entry) }
    const room = [...teamRooms, ...(rooms?.rooms ?? []), ...(rooms?.directs ?? [])].find(
      (item) => item.id === roomId,
    )
    // A one-to-one lives at its agent's address, listed or not.
    const to =
      room?.kind === 'direct' && room.leadAgentId
        ? `/b?with=${encodeURIComponent(room.leadAgentId)}`
        : roomId === teamId
          ? '/b'
          : `/b?room=${encodeURIComponent(roomId)}`
    return { name: room?.name ?? (roomId === teamId ? 'Team room' : 'Another chat'), to }
  }
}

/** True once `short` has held for a moment: a card's own read is slower than the list that counted it. */
function useStillShort(short: boolean): boolean {
  const [late, setLate] = useState(false)
  useEffect(() => {
    if (!short) return
    const timer = window.setTimeout(() => setLate(true), 1500)
    return () => {
      window.clearTimeout(timer)
      setLate(false)
    }
  }, [short])
  return short && late
}

/** The room's own cards for one chat or run, in the room's own order, and how many of them aren't drawn yet. */
function Section({
  section,
  needs,
  agents,
  drawn,
  chat,
}: {
  section: NeedsSection
  needs: NeedsEverywhere
  agents: AgentSummary[]
  /** The cards on the page, by pin key, each with how many wait in its place. */
  drawn: ReadonlyMap<string, number>
  chat: { name: string; to: string | null }
}) {
  const { roomId, run, jobs, exchangeJobs, runJobs } = section
  const allJobs = needs.jobsByRoom[roomId] ?? []
  const shown = section.keys.reduce((sum, key) => sum + (drawn.get(key) ?? 0), 0)
  const short = Math.max(0, section.keys.length - shown)
  const stillShort = useStillShort(short > 0)
  const more = stillShort && (
    <span className="bold-needs-more" role="status">
      {short} more waiting
      {run ? ' in this run' : chat.to && section.closedRuns.length === 0 ? ' in this chat' : ''}
    </span>
  )
  // Its key is its own: the request beside it has the card's id as its key, and with two the same an answered one stayed.
  const behind = (card: string) => (
    <WaitsBehind key={`behind:${card}`} roomId={roomId} card={card} />
  )
  return (
    <section className="bold-needs-section" aria-label={chat.name}>
      {run ? (
        <div className="bold-needs-run" data-protected="flex">
          <span>{run.name} belongs to no chat.</span>
          {more}
          <Link className="btn sm ghost" to={boldRunLink(run.briefId)}>
            Open the run
          </Link>
        </div>
      ) : (
        <div className="bold-needs-head">
          <b>{chat.name}</b>
          {more}
          {section.closedRuns.map((closed) => (
            <Link key={closed.id} className="btn sm ghost" to={boldRunLink(closed.briefId)}>
              Open the run
            </Link>
          ))}
          {chat.to && (
            <Link className="btn sm ghost" to={chat.to}>
              Open chat
            </Link>
          )}
        </div>
      )}
      {/* The room's slot class gives the cards their place and size (`fallback`: full width, as in an empty room). */}
      <div className="bold-needs-slot bold-needs-fallback bold-needs-cards" data-protected="flex">
        <RoomApprovals
          roomId={roomId}
          approvals={section.approvals}
          messages={[]}
          jobs={allJobs}
          selectedJob="all"
          agents={agents}
          foot={behind}
        />
        <OneAtATime what="question">
          <RoomQuestions
            questions={section.questions}
            jobs={allJobs}
            agents={agents}
            foot={behind}
          />
        </OneAtATime>
        {exchangeJobs.length > 0 && <RoomExchanges jobs={exchangeJobs} agents={agents} />}
        {reportBackWaiting(jobs).length > 0 && <RoomReportBacks roomId={roomId} jobs={jobs} />}
        <OneAtATime what="decision">
          <RunSafetyRequests jobs={runJobs} agents={agents} />
        </OneAtATime>
        <TaskRequests tasks={section.tasks} agents={agents} />
      </div>
    </section>
  )
}

/**
 * RT.U1-6: everything waiting for an answer, from every chat and workflow run, with the room's own cards. The bell's panel
 * holds it (NeedsPanel.tsx): `title` takes the focus when the last card goes, `engaged` says a person is at the cards.
 */
export function NeedsCards({
  title,
  open,
  engaged,
}: {
  title: RefObject<HTMLElement | null>
  open: boolean
  engaged: boolean
}) {
  const needs = useNeedsEverywhere()
  const agents = useStreamQuery(agentsQuery).data ?? []
  const approvals = useApprovals()
  const questions = (useStreamQuery(questionsQuery).data ?? []).filter(questionNeedsYou)
  const chatOf = useChatOf(needs.teamId)
  const pins = usePinRegistry()
  const page = useRef<HTMLDivElement>(null)
  const { announcement, questionAnnouncement, onFocusKey } = useNeedsAnnounce({
    cards: pins.cards,
    total: needs.total,
    ready: needs.ready && approvals.status === 'success',
    questions,
    agents,
    page,
    title,
  })
  const code = useCodeNeeds(needs.asks)
  const memory = useMemoryWaiting().data ?? []
  const connectors = [...needs.signIns, ...needs.programs]
  const drawn = new Map(pins.cards.map((card) => [card.key, card.count ?? 1]))
  // A later reread is not "Loading…" again: the line is a live region and would be spoken each time.
  const [wasReady, setWasReady] = useState(false)
  if (needs.ready && !wasReady) setWasReady(true)
  // Newest first until everything is read and drawn, or a person is at the cards: then nothing changes places.
  const drawnAll = useStillShort(open && wasReady)
  const hold = open && (engaged || drawnAll)
  const ranks = useKeptRanks(pins.cards, hold)
  const order = useKeptOrder(
    [
      ...needs.sections.map((section) => ({ id: section.id, at: sectionAt(section, pins.cards) })),
      ...(code.shown.length > 0
        ? [{ id: CODE, at: latestOf(code.shown.map(({ at }) => at)) }]
        : []),
      ...(connectors.length > 0
        ? [{ id: CONNECTORS, at: latestOf(connectors.map(({ since }) => since)) }]
        : []),
      ...(needs.goals.length > 0
        ? [{ id: GOALS, at: latestOf(needs.goals.map(({ paused }) => paused!.at)) }]
        : []),
    ],
    hold,
  )
  const tasks = needs.sections.flatMap((section) => section.tasks)
  const byId = new Map(needs.sections.map((section) => [section.id, section]))

  let empty: ReactNode = null
  if (needs.total === 0 && !needs.incomplete && memory.length === 0)
    empty =
      needs.ready || wasReady ? (
        <p className="bold-needs-empty">Nothing waiting.</p>
      ) : (
        <p className="bold-needs-empty" role="status">
          Loading…
        </p>
      )

  return (
    <PinsProvider value={{ register: pins.value.register, ranks }}>
      <div
        ref={page}
        className="bold-needs-page"
        onFocus={(event) => {
          const card = event.target.closest('[data-pin-key]')
          onFocusKey(card?.getAttribute('data-pin-key') ?? '')
        }}
      >
        <span className="bold-sr-only" role="status">
          {announcement}
        </span>
        <span className="bold-sr-only" role="status">
          {questionAnnouncement}
        </span>
        {needs.incomplete && (
          <p className="bold-needs-empty" role="alert">
            Couldn’t check everything. There may be more.
          </p>
        )}
        {empty}
        {(['start', 'complete'] as const).map((kind) => (
          // What one turn gave out is one card with one press already.
          <SeveralTasks
            key={kind}
            kind={kind}
            tasks={kind === 'complete' || inSeveralGifts(tasks) ? tasks : []}
            agents={agents}
          />
        ))}
        {needs.fenced && (
          <div
            className="bold-needs-slot bold-needs-fallback bold-needs-cards"
            data-protected="flex"
          >
            <RoomFence />
          </div>
        )}
        {order.map((id) => {
          if (id === CODE) return <NeedsAsks key={id} code={code} />
          if (id === GOALS) return <NeedsGoals key={id} goals={needs.goals} />
          if (id === CONNECTORS)
            return <NeedsConnectors key={id} ended={needs.signIns} programs={needs.programs} />
          const section = byId.get(id)!
          return (
            <Section
              key={id}
              section={section}
              needs={needs}
              agents={agents}
              drawn={drawn}
              chat={
                section.run
                  ? { name: section.run.name, to: null }
                  : section.roomId === NO_CHAT
                    ? { name: 'No chat yet', to: null }
                    : chatOf(section.roomId)
              }
            />
          )
        })}
        {memory.length > 0 && <NeedsMemory waiting={memory} agents={agents} />}
      </div>
    </PinsProvider>
  )
}
