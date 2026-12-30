import type { AgentSummary, WatchOverviewItem } from '@score/contract'
import type { ReactNode } from 'react'
import { Link } from 'react-router'
import { AgentMoreMenu } from './agent-page/AgentMoreMenu.tsx'
import { agentDisplayName, canTalkTo } from './bold-agents.ts'
import { boldAgentScreenLink } from './bold-links.ts'
import { screenKind, type ScreenKind } from './screens/screen-state.ts'

export type ScreenAction = { label: string; run: () => void; disabled?: boolean }

/** The head of an opened screen (prototype `.subhead`): the way back, whose desktop, the chip, then what can be done. */
export function BoldScreenHeader({
  agent,
  kind,
  chip,
  control,
  onFullScreen,
  actions,
  others,
}: {
  agent: AgentSummary
  kind: ScreenKind
  chip: ReactNode
  /** Take over, or Give back control. */
  control: ReactNode
  onFullScreen: () => void
  /** What the ⋯ menu does, in order. */
  actions: ScreenAction[]
  others: WatchOverviewItem[]
}) {
  const name = agentDisplayName(agent)
  return (
    <header className="bold-screen-head">
      <Link className="btn ghost bold-screen-back" to="/b/screens" aria-label="Back to Screens">
        ← Screens
      </Link>
      <h1 id="bold-screen-title">
        {name}’s {kind}
      </h1>
      {chip}
      <div className="bold-screen-actions">
        {control}
        {canTalkTo(agent) && (
          <Link className="btn ghost" to={`/b?with=${encodeURIComponent(agent.id)}`}>
            Message {name}
          </Link>
        )}
        <button
          type="button"
          className="btn ghost"
          aria-label="Full screen"
          title="Full screen"
          onClick={onFullScreen}
        >
          ⤢ <span className="bold-screen-words">Full screen</span>
        </button>
        <AgentMoreMenu>
          {(close) => (
            <>
              {actions.map((action) => (
                <button
                  key={action.label}
                  type="button"
                  role="menuitem"
                  disabled={action.disabled}
                  onClick={() => {
                    close()
                    action.run()
                  }}
                >
                  {action.label}
                </button>
              ))}
              <Link role="menuitem" to="/terminal" onClick={close}>
                Open in terminal
              </Link>
              {others.map((item) => (
                <Link
                  key={item.agent.id}
                  role="menuitem"
                  to={boldAgentScreenLink(item.agent.id)}
                  onClick={close}
                >
                  {agentDisplayName(item.agent)}’s {screenKind(item.agent, null)}
                </Link>
              ))}
            </>
          )}
        </AgentMoreMenu>
      </div>
    </header>
  )
}
