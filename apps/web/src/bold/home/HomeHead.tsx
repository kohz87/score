import type { AgentSummary } from '@score/contract'
import { useId, useRef, useState } from 'react'
import { Link } from 'react-router'
import { AgentGlyph } from '../../components/AgentGlyph.tsx'
import { agentDisplayName, agentMood } from '../bold-agents.ts'
import { useMenuPlacement } from '../room/menu-placement.ts'
import { DotsIcon, moveInMenu, useMenu } from '../room/menu-primitives.tsx'
import { useChooseMain } from './use-choose-main.ts'

/** The head of Home: who the main agent is, what it may do, and the menu that changes who it is. */
export function HomeHead({
  agent,
  candidates,
}: {
  agent: AgentSummary
  candidates: AgentSummary[]
}) {
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLSpanElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const menuId = useId()
  useMenuPlacement(root, open)
  const close = useMenu(open, setOpen, root, trigger)
  const { choose, busy, error } = useChooseMain()
  const pick = (agentId: string | null) => {
    close()
    void choose(agentId)
  }
  const others = candidates.filter(({ id }) => id !== agent.id)
  return (
    <header className="bold-room-head bold-home-head">
      <AgentGlyph agent={agent} size="md" bare decorative mood={agentMood(agent)} />
      <div className="bold-room-head-main">
        <h1 className="roomtitle" tabIndex={-1}>
          {agentDisplayName(agent)}
        </h1>
        <p className="bold-home-quiet">
          Your main agent<span className="bold-home-wide"> · acts only when you ask</span>
        </p>
      </div>
      <Link className="btn ghost" to={`/b/agents/${encodeURIComponent(agent.id)}`}>
        What it may do
      </Link>
      <span className="bold-job-menu-wrap" ref={root}>
        <button
          ref={trigger}
          type="button"
          className="icon-btn sm"
          aria-label="Home menu"
          aria-haspopup="menu"
          aria-expanded={open}
          aria-controls={open ? menuId : undefined}
          disabled={busy}
          onClick={() => setOpen((value) => !value)}
        >
          <DotsIcon />
        </button>
        {open && (
          <div
            className="menu bold-job-menu"
            id={menuId}
            role="menu"
            aria-label="Main agent"
            data-protected="flex"
            onKeyDown={moveInMenu}
          >
            {others.map((other) => (
              <button
                key={other.id}
                type="button"
                role="menuitem"
                className="mi"
                onClick={() => pick(other.id)}
              >
                Make {agentDisplayName(other)} the main agent
              </button>
            ))}
            <button type="button" role="menuitem" className="mi" onClick={() => pick(null)}>
              Have no main agent
            </button>
          </div>
        )}
      </span>
      {error && (
        <p className="bold-home-error" role="alert">
          {error}
        </p>
      )}
    </header>
  )
}
