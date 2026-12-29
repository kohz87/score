import type { AgentSummary, Room } from '@score/contract'
import { useStreamQuery } from '../../data/query-client.ts'
import { roomsQuery } from '../../routes/chat/queries.ts'
import { AgentsInChat } from '../chats/AgentsInChat.tsx'
import { useOpenGoal } from './goal-queries.ts'
import { useGoalWork } from './goal-work-queries.ts'
import { GoalPanel } from './GoalPanel.tsx'
import { useAsk } from './GoalWaits.tsx'
import { stateWords } from '../work-status/work-model.ts'
import { useChatWork } from '../work-status/work-queries.ts'
import { nameIn } from '../work-status/WorkRows.tsx'
import { THIS_GOAL } from './goal-words.ts'
import { useGoalChat } from './use-room-goal.tsx'

// Beside a room (decision 257): the goal of its chat, and what each agent does for it. The room where they work on that goal
// tells the same as the room that it was given in; that of a one-to-one chat's goal stays as it is.

/** Which chat's goal is told of; without a room, none. */
function useGoalAt(room: Room, jobId: string | null) {
  const directs = useStreamQuery(roomsQuery).data?.directs
  const given = room.goalOf
  const roomId = given?.roomId ?? room.id
  const isRooms = !given || directs?.every(({ id }) => id !== given.roomId) === true
  const chat = useGoalChat(isRooms ? roomId : null, given?.jobId ?? jobId)
  return { roomId: isRooms ? roomId : null, jobId: chat.jobId, isStarted: chat.has }
}

export function RoomGoalPanel({ room, jobId }: { room: Room; jobId: string | null }) {
  const at = useGoalAt(room, jobId)
  return at.roomId === null ? null : <GoalPanel roomId={at.roomId} jobId={at.jobId} />
}

export function RoomAgents({
  room,
  jobId,
  members,
  agents,
  onNavigate,
}: {
  room: Room
  jobId: string | null
  members: AgentSummary[]
  agents: AgentSummary[]
  onNavigate: () => void
}) {
  const at = useGoalAt(room, jobId)
  const goal = useOpenGoal(at.roomId ?? '', at.jobId, at.isStarted)
  const work = useGoalWork(goal?.id ?? null)
  const asks = useAsk(work)
  const words = stateWords(useChatWork(room.id, jobId), nameIn(agents))
  const stateOf = (agentId: string): string | null => {
    if (!goal) return words.get(agentId) ?? null
    if (goal.paused) return goal.agents.some((one) => one.agentId === agentId) ? 'paused' : null
    const open = goal.parts.filter((part) => !part.own && part.agentId === agentId)
    if (open.some(({ state }) => state === 'working')) {
      const now = work?.now
      const isAsking = asks && now?.kind === 'agent' && now.agentId === agentId
      return isAsking ? 'waits for your yes' : 'works on the goal'
    }
    const waitsFor = open.filter(({ state }) => state === 'waits').at(-1)?.waitsFor
    return waitsFor ? `waits for ${waitsFor}` : null
  }
  const guests = (goal?.agents ?? []).flatMap(({ agentId }) => {
    const agent = agents.find(({ id }) => id === agentId)
    return !agent || members.some(({ id }) => id === agentId) ? [] : [{ agent, state: THIS_GOAL }]
  })
  return (
    <AgentsInChat
      members={[...members.map((agent) => ({ agent, state: stateOf(agent.id) })), ...guests]}
      onNavigate={onNavigate}
    />
  )
}
