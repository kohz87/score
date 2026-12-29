import type { AgentSummary, GoalView } from '@score/contract'
import { useGoal } from './goal-queries.ts'
import { GoalFolder } from './GoalFolder.tsx'
import { GoalForm } from './GoalForm.tsx'
import { GoalLines } from './GoalLines.tsx'
import { GoalWaits } from './GoalWaits.tsx'
import { GoalGlyph } from './goal-parts.tsx'
import { agentWords, endWords } from './goal-words.ts'
import { useGoalWork } from './goal-work-queries.ts'
import './goal.css'
import './goal-form.css'
import './goal-room.css'

const STATE = {
  waiting: 'Starts soon',
  running: 'At work',
  paused: 'Paused',
  ended: 'Ended',
} as const

/** The goal where it stands in the chat. The message holds only its id, so the card always shows how it is now. */
export function GoalCard({
  goalId,
  agents,
  readOnly,
}: {
  goalId: string
  agents: readonly AgentSummary[]
  readOnly: boolean
}) {
  const { data: goal, status } = useGoal(goalId)
  if (!goal)
    return (
      <p className="goal-quiet" role={status === 'error' ? 'alert' : 'status'}>
        {status === 'error' ? 'Couldn’t load the goal. Reload the page.' : 'Opening the goal…'}
      </p>
    )
  if (goal.state === 'filling' && !readOnly)
    return <GoalForm key={goal.id} goal={goal} agents={agents} mode="fill" />
  if (goal.ended?.outcome === 'discarded')
    return <p className="goal-quiet">You discarded this goal.</p>
  return <GoalAsItIs goal={goal} agents={agents} />
}

function GoalAsItIs({ goal, agents }: { goal: GoalView; agents: readonly AgentSummary[] }) {
  const { orders, lines, state } = goal
  const work = useGoalWork(state === 'running' ? goal.id : null)
  return (
    <section className="goal-card" aria-label="Goal">
      <div className="goal-head">
        <h2>Goal</h2>
        <span className="goal-quiet">
          <GoalWaits work={work} roomId={goal.roomId}>
            {state === 'filling' ? '' : STATE[state]}
          </GoalWaits>
        </span>
      </div>
      <p className="goal-words">{orders.text}</p>
      <div>
        <span className="goal-label">Agents</span>
        <ul className="goal-chips">
          {goal.agents.map((agent) => (
            <li key={agent.agentId} className="goal-chip goal-chip--still">
              <GoalGlyph id={agent.agentId} agents={agents} />
              {agent.name}
              {agentWords(agent, goal.room).map((words) => (
                <span key={words} className="goal-quiet">
                  {words}
                </span>
              ))}
            </li>
          ))}
        </ul>
      </div>
      <GoalFolder goal={goal} starts={orders.starts} />
      <div>
        <span className="goal-label">Ends</span>
        <p>
          {endWords(orders.end)}
          {orders.stopEarly && ', or earlier when nothing is left to do'}
        </p>
      </div>
      {lines.length > 0 && (
        <div>
          <span className="goal-label">Done when</span>
          <GoalLines lines={lines} />
        </div>
      )}
    </section>
  )
}
