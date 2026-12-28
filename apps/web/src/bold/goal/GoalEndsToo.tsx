import { useStartedGoals } from './goal-queries.ts'

/** Said before an agent is removed: the goals in its chats can't go on without it. */
export function GoalEndsToo({ agentId, name }: { agentId: string; name: string }) {
  const goals = (useStartedGoals().data ?? []).filter((goal) => goal.agentId === agentId)
  return goals.map(({ id, text }) => (
    <p key={id}>
      {name} has a goal that hasn’t ended: “{text}”. It ends too, as not met.
    </p>
  ))
}
