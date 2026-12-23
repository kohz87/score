import type { AgentSummary, Workbench } from '@score/contract'
import { BrowserPane, EditorPane, TerminalPane } from '../routes/watch/WatchStage.tsx'
import { clock } from '../routes/watch/watch-model.ts'
import { agentDisplayName } from './bold-agents.ts'

/** An agent's last screen as Watch recorded it: read-only, no input reaches it. */
export function ScreenView({
  screen,
  agent,
}: {
  screen: Workbench['screens'][number]
  agent: AgentSummary | undefined
}) {
  const frame = screen.frame
  const name = agent ? agentDisplayName(agent) : frame.agentId
  return (
    <section className="bold-bench-screen" aria-label={`${name}’s screen`}>
      <div className="bold-bench-screen-frame">
        {frame.terminal && <TerminalPane terminal={frame.terminal} live={false} />}
        {frame.editor && <EditorPane editor={frame.editor} />}
        {frame.browser && <BrowserPane browser={frame.browser} />}
      </div>
      <p className="bold-bench-caption">
        {frame.caption} · <time dateTime={frame.at}>{clock(frame.at)}</time>
      </p>
    </section>
  )
}
