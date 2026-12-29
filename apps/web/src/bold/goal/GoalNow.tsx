import type { AgentSummary, GoalView } from '@score/contract'
import { useGoal } from './goal-queries.ts'
import { partsWaiting } from './goal-words.ts'
import { useGoalWork, useRunWork } from './goal-work-queries.ts'
import { GoalTree } from './GoalTree.tsx'
import { GoalUse } from './GoalUse.tsx'
import { useAsk } from './GoalWaits.tsx'
import './goal.css'
import './goal-work.css'

/** What works on the goal, and its parts with what one of them waits for. */
export function useGoalParts(goal: GoalView) {
  const work = useGoalWork(goal.id)
  const now = work?.now?.kind === 'agent' ? work.now : null
  const run = useRunWork(now?.runId ?? null)
  const asks = useAsk(work)
  const waitsFor = asks ? 'your yes' : run?.state === 'asking' ? 'your answer' : null
  const parts = now && waitsFor ? partsWaiting(goal.parts, now.agentId, waitsFor) : goal.parts
  return { work, run, parts }
}

/** In the window with all steps, under the round at work: where the strip has the step count, both are found only here. */
export function GoalNow({ goalId, agents }: { goalId: string; agents: readonly AgentSummary[] }) {
  const goal = useGoal(goalId).data
  return goal ? <Now goal={goal} agents={agents} /> : null
}
function Now({ goal, agents }: { goal: GoalView; agents: readonly AgentSummary[] }) {
  const { work, parts } = useGoalParts(goal)
  return (
    <>
      {parts.length > 0 && (
        <section className="wst-goal">
          <h4>Who does what</h4>
          <GoalTree parts={parts} agents={agents} on={goal} paused={goal.state === 'paused'} />
        </section>
      )}
      <GoalUse use={work?.use ?? null} over={goal.state === 'ended'} heading="h4" />
    </>
  )
}
