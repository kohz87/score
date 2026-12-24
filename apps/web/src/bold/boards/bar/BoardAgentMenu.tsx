import type { AgentSummary } from '@score/contract'
import { useId, useRef, useState } from 'react'
import { Link } from 'react-router'
import { AgentGlyph } from '../../../components/AgentGlyph.tsx'
import { agentDisplayName } from '../../bold-agents.ts'
import { ChevronIcon } from '../../BoldIcons.tsx'
import { onChoiceMenuKeyDown, useChoiceMenu } from '../../choice-menu.ts'

/** Where the switches of an agent are that let it draw. */
export const drawingSwitch = (agentId: string) =>
  `/b/agents/${encodeURIComponent(agentId)}#agent-score-access`

/** Who is asked. One that may not draw yet stands there with the way to its switch. */
export function BoardAgentMenu({
  agents,
  may,
  agent,
  onPick,
}: {
  agents: readonly AgentSummary[]
  /** By agent: whether it may draw; null when that couldn't be read. */
  may: ReadonlyMap<string, boolean | null | undefined>
  agent: AgentSummary | undefined
  onPick: (agentId: string) => void
}) {
  const [open, setOpen] = useState(false)
  const button = useRef<HTMLButtonElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  const id = useId()
  useChoiceMenu({ open, setOpen, button, menu })
  return (
    <span className="board-bar-menu">
      <button
        ref={button}
        type="button"
        className="board-bar-pick"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        aria-label={agent ? `Agent: ${agentDisplayName(agent)}. Change` : 'Choose an agent'}
        onClick={() => setOpen(!open)}
      >
        {agent && <AgentGlyph agent={agent} size="xs" bare decorative />}
        <span className="board-bar-name">
          {agent ? agentDisplayName(agent) : 'Choose an agent'}
        </span>
        <ChevronIcon />
      </button>
      {open && (
        <div
          ref={menu}
          id={id}
          className="board-bar-list"
          role="menu"
          aria-label="Which agent"
          onKeyDown={(event) => onChoiceMenuKeyDown(event, menu.current)}
        >
          {agents.map((one) => {
            const inside = (
              <>
                <AgentGlyph agent={one} size="xs" bare decorative />
                <span className="board-bar-name">{agentDisplayName(one)}</span>
              </>
            )
            return may.get(one.id) === true ? (
              <button
                key={one.id}
                type="button"
                role="menuitemradio"
                aria-checked={one.id === agent?.id}
                onClick={() => {
                  setOpen(false)
                  onPick(one.id)
                }}
              >
                {inside}
              </button>
            ) : (
              <Link key={one.id} role="menuitem" to={drawingSwitch(one.id)}>
                {inside}
                <small>
                  {may.get(one.id) === false ? 'Turn on drawing' : 'Look at its switch'}
                </small>
              </Link>
            )
          })}
        </div>
      )}
    </span>
  )
}
