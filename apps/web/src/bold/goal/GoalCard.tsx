import type { AgentSummary, GoalView } from '@score/contract'
import { useGoal } from './goal-queries.ts'
import { GoalForm } from './GoalForm.tsx'
import { GoalLines } from './GoalLines.tsx'
import { GoalGlyph } from './goal-parts.tsx'
import { agentWords, endWords, lasted } from './goal-words.ts'
import './goal.css'
import './goal-form.css'

const STATE = {
  waiting: 'Starts soon',
  running: 'At work',
  paused: 'Paused',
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
  if (goal.ended) return <GoalEnded goal={goal} />
  return <GoalAsItIs goal={goal} agents={agents} />
}

function GoalAsItIs({ goal, agents }: { goal: GoalView; agents: readonly AgentSummary[] }) {
  const { orders, lines, state } = goal
  return (
    <section className="goal-card" aria-label="Goal">
      <div className="goal-head">
        <h2>Goal</h2>
        <span className="goal-quiet">
          {state === 'filling' || state === 'ended' ? '' : STATE[state]}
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
              {agentWords(agent).map((words) => (
                <span key={words} className="goal-quiet">
                  {words}
                </span>
              ))}
            </li>
          ))}
        </ul>
      </div>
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

function GoalEnded({ goal }: { goal: GoalView }) {
  const { ended, startedAt, round, lines } = goal
  const met = ended!.outcome === 'met'
  const ran = lines.some(({ kind, state }) => kind === 'command' && state === 'met')
  return (
    <section className="goal-card" aria-label={met ? 'Goal met' : 'Goal not met'}>
      <div>
        <div className="goal-head">
          <h2>{met ? 'Goal met' : 'Goal not met'}</h2>
          <span className="goal-quiet">
            {round} {round === 1 ? 'round' : 'rounds'}
            {startedAt && ` · ${lasted(startedAt, ended!.at)}`}
          </span>
        </div>
        {ended!.note && <p className="goal-words">{ended!.note}</p>}
      </div>
      {lines.length > 0 ? (
        <div>
          <h3>Done when</h3>
          {ran && <p className="goal-quiet">Score ran the commands after the last change.</p>}
          <GoalLines lines={lines} />
        </div>
      ) : (
        <p className="goal-words goal-quiet">{goal.orders.text}</p>
      )}
    </section>
  )
}
