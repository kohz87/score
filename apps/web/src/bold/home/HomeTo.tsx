import type { AgentSummary } from '@score/contract'
import { useId, useRef, useState } from 'react'
import { useNavigate } from 'react-router'
import { AgentGlyph } from '../../components/AgentGlyph.tsx'
import { agentDisplayName } from '../bold-agents.ts'
import { boldRoomLink } from '../bold-links.ts'
import type { ChatEntry } from '../chats/chat-model.ts'
import { moveInMenu, useMenu } from '../room/menu-primitives.tsx'

/** Who gets the message: the main agent, or another one. A room is a talk of its own, so picking one opens it. */
export function HomeTo({
  target,
  main,
  others,
  rooms,
  onPick,
}: {
  target: AgentSummary
  main: AgentSummary
  others: AgentSummary[]
  rooms: ChatEntry[]
  onPick: (agentId: string | null) => void
}) {
  const navigate = useNavigate()
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLSpanElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const ids = useId()
  const close = useMenu(open, setOpen, root, trigger)
  const agentItem = (agent: AgentSummary) => (
    <button
      key={agent.id}
      type="button"
      role="menuitem"
      className="mi"
      aria-current={agent.id === target.id || undefined}
      onClick={() => {
        close()
        onPick(agent.id === main.id ? null : agent.id)
      }}
    >
      <AgentGlyph agent={agent} size="xs" bare decorative />
      <span className="bold-home-name">{agentDisplayName(agent)}</span>
    </button>
  )
  return (
    <span className="bold-home-to" ref={root}>
      <button
        ref={trigger}
        type="button"
        className="bold-home-to-btn"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? `${ids}-menu` : undefined}
        onClick={() => setOpen((value) => !value)}
      >
        <span>
          To <strong>{agentDisplayName(target)}</strong>
        </span>
        <span aria-hidden="true">▾</span>
      </button>
      {open && (
        <div
          className="menu bold-home-to-menu"
          id={`${ids}-menu`}
          role="menu"
          aria-label="Send to"
          data-protected="flex"
          onKeyDown={moveInMenu}
        >
          {agentItem(main)}
          {others.length > 0 && (
            <div role="group" aria-labelledby={`${ids}-agents`}>
              <p id={`${ids}-agents`}>Agents</p>
              {others.map(agentItem)}
            </div>
          )}
          {rooms.length > 0 && (
            <div role="group" aria-labelledby={`${ids}-rooms`}>
              <p id={`${ids}-rooms`}>Open a room</p>
              {rooms.map((entry) => (
                <button
                  key={entry.id}
                  type="button"
                  role="menuitem"
                  className="mi"
                  onClick={() => {
                    close(false)
                    void navigate(boldRoomLink(entry.id))
                  }}
                >
                  <span className="bold-home-name">{entry.name}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </span>
  )
}
