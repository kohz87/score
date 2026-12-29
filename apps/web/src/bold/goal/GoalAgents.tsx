import type { AgentSummary, GoalView } from '@score/contract'
import { useId, useState } from 'react'
import { giveScreen, letStart, listOf, takeOff } from './goal-form-model.ts'
import { Choice, GoalGlyph } from './goal-parts.tsx'
import { agentWords } from './goal-words.ts'
import type { GoalForm } from './use-goal-form.ts'

export const SCREENS = { browser: 'Browser', desktop: 'Desktop' } as const

/** Who works on the goal: only those on this list, and none of them gets more access than it has. */
export function GoalAgents({
  form,
  goal,
  agents,
}: {
  form: GoalForm
  goal: GoalView
  agents: readonly AgentSummary[]
}) {
  const id = useId()
  // An agent's id, or "+" while somebody is added.
  const [open, setOpen] = useState<string | null>(null)
  const { orders } = form.filled
  const { offers } = goal
  const list = listOf(orders, offers)
  const rest = offers.agents.filter(({ agentId }) => !list.some((one) => one.agentId === agentId))
  const chosen = list.find(({ agentId }) => agentId === open)
  const known = offers.agents.find(({ agentId }) => agentId === open)
  const has = (open && offers.screens[open]) || []
  const change = (next: (current: typeof orders) => typeof orders) =>
    form.write((filled) => ({ ...filled, orders: next(filled.orders) }))
  return (
    <div role="group" aria-labelledby={`${id}-label`}>
      <span className="goal-label" id={`${id}-label`}>
        Agents
      </span>
      <div className="goal-chips">
        {list.map((agent) => (
          <button
            key={agent.agentId}
            type="button"
            className="goal-chip"
            aria-expanded={open === agent.agentId}
            onClick={() => setOpen(open === agent.agentId ? null : agent.agentId)}
          >
            <GoalGlyph id={agent.agentId} agents={agents} />
            {agent.name}
            {agentWords(agent).map((words) => (
              <span key={words} className="goal-quiet">
                {words}
              </span>
            ))}
          </button>
        ))}
        {rest.length > 0 && (
          <button
            type="button"
            className="goal-chip"
            aria-label="Add an agent"
            aria-expanded={open === '+'}
            onClick={() => setOpen(open === '+' ? null : '+')}
          >
            + Add
          </button>
        )}
      </div>
      {open === '+' && rest.length > 0 && (
        <div className="goal-box" role="group" aria-label="Add an agent">
          {rest.map(({ agentId, name, label }) => (
            <button
              key={agentId}
              type="button"
              className="goal-chip"
              onClick={() => {
                change((current) => ({ ...current, added: [...current.added, agentId] }))
                setOpen(agentId)
              }}
            >
              <GoalGlyph id={agentId} agents={agents} />
              {name}
              <span className="goal-quiet">{label}</span>
            </button>
          ))}
        </div>
      )}
      {chosen && (
        <div className="goal-box" role="group" aria-label={chosen.name}>
          <b>{chosen.name}</b>
          <span className="goal-quiet goal-grow">
            {known?.label ?? 'It can’t work on a goal now'}
          </span>
          {chosen.starts ? (
            <span className="goal-quiet">Gets the goal first</span>
          ) : (
            <button
              type="button"
              className="btn sm"
              onClick={() => change((current) => letStart(current, chosen.agentId))}
            >
              Let it start
            </button>
          )}
          {!chosen.starts && !chosen.named && (
            <button
              type="button"
              className="btn sm"
              onClick={() => {
                change((current) => takeOff(current, chosen.agentId))
                setOpen(null)
              }}
            >
              Remove
            </button>
          )}
          <div className="goal-screen">
            <span className="goal-quiet">Screen</span>
            {has.length === 0 ? (
              <span>None. You can turn one on on its page.</span>
            ) : (
              <Choice
                name={`${id}-screen`}
                label="Screen"
                value={chosen.screen ?? 'none'}
                options={[['none', 'None'], ...has.map((kind) => [kind, SCREENS[kind]] as const)]}
                onChange={(kind) =>
                  change((current) =>
                    giveScreen(current, chosen.agentId, kind === 'none' ? null : kind),
                  )
                }
              />
            )}
          </div>
        </div>
      )}
    </div>
  )
}
