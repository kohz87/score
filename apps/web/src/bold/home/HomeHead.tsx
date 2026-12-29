import type { AgentSummary, HomeLooking } from '@score/contract'
import { useId, useRef, useState } from 'react'
import { Link } from 'react-router'
import { AgentGlyph } from '../../components/AgentGlyph.tsx'
import { agentDisplayName, agentMood } from '../bold-agents.ts'
import { useMenuPlacement } from '../room/menu-placement.ts'
import { DotsIcon, moveInMenu, useMenu } from '../room/menu-primitives.tsx'
import { timeAgo } from '../../routes/knowledge/knowledge-paths.ts'
import { useClock } from '../../data/use-clock.ts'
import { HomeWorkButton } from '../work-status/HomeWorkButton.tsx'
import { useChooseMain } from './use-choose-main.ts'
import { useNewChat } from './use-new-chat.ts'

/** What it does by itself, for a wide head and for a phone's. */
function lookWords(looking: HomeLooking | null, now: number): [string, string] {
  if (!looking?.look.on) return ['acts only when you ask', 'Your main agent']
  if (looking.running) return ['looking around now', 'Looking around']
  if (!looking.lookedAt) return ['looks around by itself', 'Looks around']
  const ago = timeAgo(looking.lookedAt, now)
  return [`looked around ${ago}`, `Looked ${ago}`]
}

/** The head of Home: who the main agent is, what it may do, and the menu that changes who it is. */
export function HomeHead({
  agent,
  candidates,
  looking,
}: {
  agent: AgentSummary
  candidates: AgentSummary[]
  looking: HomeLooking | null
}) {
  const now = useClock(60_000)
  const [wide, narrow] = lookWords(looking, now)
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLSpanElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const menuId = useId()
  useMenuPlacement(root, open)
  const close = useMenu(open, setOpen, root, trigger)
  const { choose, ...choosing } = useChooseMain()
  const fresh = useNewChat()
  const busy = choosing.busy || fresh.busy
  const error = choosing.error ?? fresh.error
  const pick = (agentId: string | null) => {
    close()
    void choose(agentId)
  }
  const others = candidates.filter(({ id }) => id !== agent.id)
  return (
    <header className="bold-room-head bold-home-head">
      <AgentGlyph agent={agent} size="md" bare decorative mood={agentMood(agent)} />
      <div className="bold-home-who">
        <div className="bold-room-head-main">
          <h1 className="roomtitle" tabIndex={-1}>
            {agentDisplayName(agent)}
          </h1>
          <p className="bold-home-quiet">
            <span className="bold-home-wide">Your main agent · {wide}</span>
            <span className="bold-home-narrow">{narrow}</span>
          </p>
        </div>
        <HomeWorkButton />
      </div>
      <Link className="btn ghost" to="/b/settings/rules">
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
            <button
              type="button"
              role="menuitem"
              className="mi"
              onClick={() => {
                close()
                void fresh.begin()
              }}
            >
              New chat
            </button>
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
