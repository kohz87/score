import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Link } from 'react-router'
import type { AgentSummary } from '@score/contract'
import { useStreamQuery } from '../../data/query-client.ts'
import { questionNeedsYou, questionsQuery } from '../../data/question-queries.ts'
import { useMediaQuery } from '../../data/use-media.ts'
import { agentsQuery, approvalsQuery, roomsQuery } from '../../routes/chat/queries.ts'
import { boldRunLink } from '../bold-links.ts'
import { PHONE } from '../bold-shell-model.ts'
import { chatAddress } from '../chats/chat-model.ts'
import { useChatLists } from '../chats/chat-queries.ts'
import { RoomApprovals } from '../room/ApprovalRequests.tsx'
import { RoomExchanges } from '../room/ExchangeRequests.tsx'
import { NeedsFocusTracker } from '../room/NeedsFocusTracker.tsx'
import { PinsProvider, usePinRegistry } from '../room/PinCards.tsx'
import { RoomReportBacks } from '../room/ReportBackRequests.tsx'
import { RoomFence } from '../room/RoomFenceCard.tsx'
import { RoomQuestions } from '../room/RoomQuestionRequests.tsx'
import { teamRoomsQuery } from '../room/room-queries.ts'
import { RoomTaskRequests } from '../room/RoomTasks.tsx'
import { RunSafetyRequests } from '../room/RunSafetyRequests.tsx'
import type { NeedsSection } from './needs-model.ts'
import { useNeedsAnnounce } from './use-needs-announce.ts'
import { useNeedsEverywhere, type NeedsEverywhere } from './use-needs-everywhere.ts'
import '../room/bold-room.css'
import './needs-page.css'

/** A chat's name and address, from the list's own row; a room the list doesn't show keeps its room name. */
function useChatOf(teamId: string | null) {
  const lists = useChatLists()
  const rooms = useStreamQuery(roomsQuery).data
  const teamRooms = useStreamQuery(teamRoomsQuery).data ?? []
  const phone = useMediaQuery(PHONE)
  return (roomId: string) => {
    const entry = [...lists.groups, ...lists.directs].find((item) => item.room?.id === roomId)
    if (entry) return { name: entry.name, to: chatAddress(entry, phone) }
    const room = [...teamRooms, ...(rooms?.rooms ?? []), ...(rooms?.directs ?? [])].find(
      (item) => item.id === roomId,
    )
    const to = roomId === teamId ? '/b' : `/b?room=${encodeURIComponent(roomId)}`
    return { name: room?.name ?? (roomId === teamId ? 'Team room' : 'Another chat'), to }
  }
}

/** The room's own cards for one chat, in the room's own order. */
function Cards({
  section,
  needs,
  agents,
}: {
  section: NeedsSection
  needs: NeedsEverywhere
  agents: AgentSummary[]
}) {
  const { roomId, jobs } = section
  const allJobs = needs.jobsByRoom[roomId] ?? []
  const cooking = jobs.filter((job) => job.state === 'waiting_on_you' || job.state === 'working')
  return (
    // The room's slot class gives the cards their place and size (`fallback`: full width, as in an empty room).
    <div className="bold-needs-slot bold-needs-fallback bold-needs-cards" data-protected="flex">
      <RoomApprovals
        roomId={roomId}
        approvals={section.approvals}
        messages={[]}
        jobs={allJobs}
        selectedJob="all"
        agents={agents}
      />
      <RoomQuestions questions={section.questions} jobs={allJobs} agents={agents} />
      <RoomExchanges jobs={cooking} agents={agents} />
      <RoomReportBacks roomId={roomId} jobs={jobs} />
      <RunSafetyRequests jobs={jobs.filter((job) => job.recipe !== null)} agents={agents} />
      {section.tasks > 0 && (
        <RoomTaskRequests roomId={roomId} agents={agents} teamRoom={roomId === needs.teamId} />
      )}
    </div>
  )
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

/** RT.U1-6: everything waiting for an answer, from every chat and workflow run, with the room's own cards. */
export function BoldNeedsYouPage() {
  const needs = useNeedsEverywhere()
  const agents = useStreamQuery(agentsQuery).data ?? []
  const approvals = useStreamQuery(approvalsQuery)
  const questions = (useStreamQuery(questionsQuery).data ?? []).filter(questionNeedsYou)
  const chatOf = useChatOf(needs.teamId)
  const pins = usePinRegistry()
  const page = useRef<HTMLDivElement>(null)
  const title = useRef<HTMLHeadingElement>(null)
  const { announcement, questionAnnouncement, onFocusKey } = useNeedsAnnounce({
    cards: pins.cards,
    total: needs.total,
    ready: needs.ready && approvals.status === 'success',
    questions,
    agents,
    page,
    title,
  })

  // The badge counts from the lists; a card is drawn from its own read, which may be slow or fail. Never stay silent.
  const missing = useStillShort(
    needs.ready && pins.cards.length + needs.orphans.length < needs.total,
  )

  let empty: ReactNode = null
  if (needs.total === 0 && !needs.incomplete)
    empty = needs.ready ? (
      <p className="bold-needs-empty">Nothing waiting.</p>
    ) : (
      <p className="bold-needs-empty" role="status">
        Loading…
      </p>
    )

  return (
    <PinsProvider value={pins.value}>
      <div ref={page} className="page bold-needs-page" data-ui-page="needs-you">
        <h1 ref={title} tabIndex={-1}>
          Needs you
        </h1>
        <p className="bold-needs-lede">
          Everything waiting for your answer, from every chat and workflow run.
        </p>
        <span className="bold-sr-only" role="status">
          {announcement}
        </span>
        <span className="bold-sr-only" role="status">
          {questionAnnouncement}
        </span>
        <NeedsFocusTracker onFocusKey={onFocusKey} />
        {needs.incomplete && (
          <p className="bold-needs-empty" role="alert">
            Couldn’t check everything. There may be more.
          </p>
        )}
        {missing && (
          <p className="bold-needs-empty" role="status">
            Some items aren’t shown here yet. Open the chat to see them.
          </p>
        )}
        {empty}
        {needs.fenced && (
          <div
            className="bold-needs-slot bold-needs-fallback bold-needs-cards"
            data-protected="flex"
          >
            <RoomFence />
          </div>
        )}
        {needs.sections.map((section) => {
          const chat = chatOf(section.roomId)
          return (
            <section key={section.roomId} className="bold-needs-section" aria-label={chat.name}>
              <div className="bold-needs-head">
                <b>{chat.name}</b>
                <Link className="btn sm ghost" to={chat.to}>
                  Open chat
                </Link>
              </div>
              <Cards section={section} needs={needs} agents={agents} />
            </section>
          )
        })}
        {needs.orphans.map((run) => (
          <div key={run.id} className="bold-needs-run" data-protected="flex">
            <span>{run.name} needs your answer. It belongs to no chat.</span>
            <Link className="btn sm" to={boldRunLink(run.briefId)}>
              Open the run
            </Link>
          </div>
        ))}
      </div>
    </PinsProvider>
  )
}
