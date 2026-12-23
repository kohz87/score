import type { AgentSummary, Workbench } from '@score/contract'
import { clock } from '../routes/watch/watch-model.ts'
import { agentDisplayName } from './bold-agents.ts'
import { Desk, RecordedDesk } from './screens/Desk.tsx'

/** An agent's last screen as recorded, on the same desktop as the Screens page: read-only, no input reaches it. */
export function ScreenView({
  screen,
  agent,
}: {
  screen: Workbench['screens'][number]
  agent: AgentSummary | undefined
}) {
  const { frame } = screen
  const name = agent ? agentDisplayName(agent) : frame.agentId
  return (
    <section className="bold-bench-screen" aria-label={`${name}’s screen`}>
      <Desk>
        <RecordedDesk step={{ front: frame, behind: [], history: [] }} />
      </Desk>
      <p className="bold-bench-caption">
        {frame.caption} · <time dateTime={frame.at}>{clock(frame.at)}</time>
      </p>
    </section>
  )
}
