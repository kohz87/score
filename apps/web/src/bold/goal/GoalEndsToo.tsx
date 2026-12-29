import { useStartedGoals } from './goal-queries.ts'

/** Said before an agent is removed: the goals in its chats can't go on without it, and one in a room only with another agent. */
export function GoalEndsToo({ agentId, name }: { agentId: string; name: string }) {
  const goals = (useStartedGoals().data ?? []).filter((goal) => goal.agentId === agentId)
  return goals.map(({ id, text, room }) => (
    <p key={id}>
      {room
        ? `${name} has the goal in ${room} first: “${text}”. It pauses, and you say there who takes over.`
        : `${name} has a goal that hasn’t ended: “${text}”. It ends too, as not met.`}
    </p>
  ))
}
