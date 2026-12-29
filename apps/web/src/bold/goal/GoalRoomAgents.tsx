import type { AgentSummary, GoalView } from '@score/contract'
import { useEffect, useId, useRef, useState } from 'react'
import { giveScreen, letStart, listOf, offTheCard, putOn, takeOff } from './goal-form-model.ts'
import { Choice, GoalGlyph } from './goal-parts.tsx'
import { agentWords, isGuest } from './goal-words.ts'
import { SCREENS } from './GoalAgents.tsx'
import type { GoalForm } from './use-goal-form.ts'
import './goal-room.css'

/**
 * Who works on the goal of a room (decision 257): its members, and whoever the person names from outside, for this goal only. What
 * opens lies over the card, so nothing in it moves.
 */
export function GoalRoomAgents({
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
  const root = useRef<HTMLDivElement>(null)
  const { orders } = form.filled
  const { offers, room = null } = goal
  const list = listOf(orders, offers, room)
  const chosen = list.find(({ agentId }) => agentId === open)
  const cannot = room?.cannot ?? []
  const change = (next: (current: typeof orders) => typeof orders) =>
    form.write((filled) => ({ ...filled, orders: next(filled.orders) }))
  /** The keyboard goes back to what opened it, as what it stood on is gone. */
  const close = (to: string | null = open) => {
    setOpen(null)
    const at = `[data-chip="${CSS.escape(to ?? '+')}"]`
    requestAnimationFrame(() => root.current?.querySelector<HTMLElement>(at)?.focus())
  }
  useEffect(() => {
    if (open === null) return
    const outside = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(null)
    }
    document.addEventListener('pointerdown', outside)
    return () => document.removeEventListener('pointerdown', outside)
  }, [open])
  return (
    <div
      ref={root}
      className="goal-at"
      role="group"
      aria-labelledby={`${id}-label`}
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || open === null) return
        event.stopPropagation()
        close()
      }}
    >
      <span className="goal-label" id={`${id}-label`}>
        Agents
      </span>
      <div className="goal-chips">
        {list.map((agent) => (
          <button
            key={agent.agentId}
            type="button"
            className="goal-chip"
            data-chip={agent.agentId}
            aria-expanded={open === agent.agentId}
            onClick={() => setOpen(open === agent.agentId ? null : agent.agentId)}
          >
            <GoalGlyph id={agent.agentId} agents={agents} />
            {agent.name}
            {agentWords(agent, room).map((words) => (
              <span key={words} className="goal-quiet">
                {words}
              </span>
            ))}
          </button>
        ))}
        <button
          type="button"
          className="goal-chip"
          data-chip="+"
          aria-label="Add an agent"
          aria-expanded={open === '+'}
          onClick={() => setOpen(open === '+' ? null : '+')}
        >
          + Add
        </button>
      </div>
      {list.length === 0 && (
        <p className="goal-note">Nobody on the card can start it. Add an agent.</p>
      )}
      {cannot.length > 0 && (
        <p className="goal-quiet goal-note">
          {cannot.join(', ')} can’t work on a goal. Only Claude Code and Codex agents can.
        </p>
      )}
      {open === '+' && (
        <AddAgent
          {...{ goal, agents }}
          listed={list.map(({ agentId }) => agentId)}
          onAdd={(agentId) => {
            change((current) => putOn(current, agentId, list.length === 0))
            close(agentId)
          }}
        />
      )}
      {chosen && (
        <div className="goal-box goal-lies" role="group" aria-label={chosen.name}>
          <b>{chosen.name}</b>
          <span className="goal-quiet goal-grow">
            {offers.agents.find(({ agentId }) => agentId === open)?.label ??
              'It can’t work on a goal now'}
            {isGuest(room, chosen.agentId) && ' · not in this room'}
          </span>
          {chosen.starts ? (
            <span className="goal-quiet">Gets the goal first</span>
          ) : (
            <button
              type="button"
              className="btn sm ghost"
              onClick={() => {
                change((current) => {
                  const next = letStart(current, chosen.agentId)
                  // Whoever has left doesn't come back by this.
                  return room?.left ? takeOff(next, room.left.agentId) : next
                })
                close()
              }}
            >
              Let it start
            </button>
          )}
          {list.length > 1 && (
            <button
              type="button"
              className="btn sm ghost"
              onClick={() => {
                change((current) => offTheCard(current, chosen.agentId, offers))
                close('+')
              }}
            >
              Take off
            </button>
          )}
          <div className="goal-screen">
            <span className="goal-quiet">Screen</span>
            {(offers.screens[chosen.agentId] ?? []).length === 0 ? (
              <span>None. You can turn one on on its page.</span>
            ) : (
              <Choice
                name={`${id}-screen`}
                label="Screen"
                value={chosen.screen ?? 'none'}
                options={[
                  ['none', 'None'],
                  ...offers.screens[chosen.agentId]!.map((kind) => [kind, SCREENS[kind]] as const),
                ]}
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

function AddAgent({
  goal,
  agents,
  listed,
  onAdd,
}: {
  goal: GoalView
  agents: readonly AgentSummary[]
  listed: readonly string[]
  onAdd: (agentId: string) => void
}) {
  const [typed, setTyped] = useState('')
  const name = typed.trim().replace(/^@/, '').toLowerCase()
  const fits = goal.offers.agents.filter(
    (agent) =>
      !listed.includes(agent.agentId) &&
      (agent.agentId.startsWith(name) || agent.name.toLowerCase().startsWith(name)),
  )
  return (
    <div className="goal-box goal-lies" role="group" aria-label="Add an agent">
      <input
        autoFocus
        className="goal-field"
        placeholder="@name"
        aria-label="Name of the agent"
        autoComplete="off"
        value={typed}
        onChange={({ target }) => setTyped(target.value)}
        onKeyDown={(event) => {
          if (event.key !== 'Enter') return
          event.preventDefault()
          if (fits[0] && name) onAdd(fits[0].agentId)
        }}
      />
      <div className="goal-chips goal-full">
        {fits.map(({ agentId, name }) => (
          <button key={agentId} type="button" className="goal-chip" onClick={() => onAdd(agentId)}>
            <GoalGlyph id={agentId} agents={agents} />
            {name}
            <span className="goal-quiet">
              {isGuest(goal.room, agentId) ? 'not in this room' : 'in this room'}
            </span>
          </button>
        ))}
        {fits.length === 0 && (
          <span className="goal-quiet">
            {name ? 'No coding agent with this name.' : 'Every coding agent is on the card.'}
          </span>
        )}
      </div>
      <p className="goal-quiet goal-full">
        Someone from outside the room joins for this goal only.
      </p>
    </div>
  )
}
