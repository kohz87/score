import type { AgentSummary, Job, Room } from '@score/contract'
import { Link, useSearchParams } from 'react-router'
import { useStreamQuery } from '../../data/query-client.ts'
import { roomsQuery } from '../../routes/chat/queries.ts'
import { agentDisplayName } from '../bold-agents.ts'
import { boldChatLink, boldRoomLink } from '../bold-links.ts'
import { useFollowEnd } from '../room/follow-end.ts'
import { NeedsSlot, NeedsSlotsProvider, slotIds } from '../room/needs-slots.tsx'
import { teamRoomsQuery } from '../room/room-queries.ts'
import { RoomMessageStream } from '../room/RoomMessageStream.tsx'
import { RoomRequests } from '../room/RoomRequests.tsx'
import './goal.css'
import './goal-work.css'

/** The room where agents work on the goals of a chat (decision 241). It is only read: the person writes in that chat. */
export function GoalRoom({
  room,
  goalOf,
  jobs,
  agents,
}: {
  room: Room
  goalOf: NonNullable<Room['goalOf']>
  jobs: Job[]
  agents: AgentSummary[]
}) {
  const [params, setParams] = useSearchParams()
  const seek = params.get('message')
  const lists = useStreamQuery(roomsQuery).data
  const teamRooms = useStreamQuery(teamRoomsQuery).data ?? []
  const directs = lists?.directs ?? []
  const given = [...(lists?.rooms ?? []), ...teamRooms].find(({ id }) => id === goalOf.roomId)
  const agentId = directs.find(({ id }) => id === goalOf.roomId)?.members[0]
  const agent = agents.find(({ id }) => id === agentId)
  const stream = useFollowEnd(`${room.id}:chat`, seek !== null)
  const back = given ? boldRoomLink(given.id) : agentId ? boldChatLink(agentId, goalOf.jobId) : null
  return (
    <NeedsSlotsProvider>
      <p className="goal-room-line">
        {back && <Link to={back}>← Goal</Link>}
        <span className="goal-quiet">
          {given
            ? `Works on the goal you gave in ${given.name}`
            : agent
              ? `Works on the goal you gave ${agentDisplayName(agent)}`
              : 'Works on a goal of yours'}
        </span>
      </p>
      <RoomRequests roomId={room.id} jobs={jobs} agents={agents} selectedJob="all" />
      <div className="stream" id="bold-room-stream" ref={stream}>
        <RoomMessageStream
          roomId={room.id}
          jobs={jobs}
          agents={agents}
          showDeleted={false}
          readOnly
          seek={seek}
          focusTopic={null}
          systemLines={[]}
          onSeeked={() => {
            const next = new URLSearchParams(params)
            next.delete('message')
            setParams(next, { replace: true })
          }}
        />
      </div>
      <NeedsSlot id={slotIds.chip} className="bold-needs-chip-slot" />
      <p className="goal-room-line goal-quiet">Write to it in the chat with the goal.</p>
    </NeedsSlotsProvider>
  )
}
