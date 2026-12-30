import type { AgentDetail } from '@score/contract'
import { SubagentsCard } from '../agent-more/SubagentsCard.tsx'
import { runtimeLabel } from '../../components/runtime-label.ts'
import { PartRow } from '../parts/PartRow.tsx'
import { useAgentSubagents } from '../subagents/subagent-queries.ts'
import { isCodingProgram } from './engine-sections.ts'
import { ModelRow } from './ModelRow.tsx'
import { subagentsSummary } from './model-summaries.ts'

/** The helpers an agent may have, a row of Runs on like the others. Codex has no such setting, and the row says so. */
export function SubagentsRow({
  agent,
  open,
  onToggle,
}: {
  agent: AgentDetail
  open: boolean
  onToggle: () => void
}) {
  const { data, isError } = useAgentSubagents(agent.id)
  if (data?.control === 'none')
    return (
      <PartRow id="agent-subagents-row" label="Subagents">
        Subagents aren’t supported here yet
        <span className="small muted bold-row-note">
          Score can’t turn them off or follow them on {runtimeLabel(agent.runtime)} yet, so it asks
          this agent not to use them. That’s a request, not a limit.
        </span>
      </PartRow>
    )
  return (
    <ModelRow
      id="agent-subagents-row"
      label="Subagents"
      summary={
        isError
          ? 'Couldn’t load the subagent settings.'
          : data
            ? subagentsSummary(data, isCodingProgram(agent))
            : 'Loading…'
      }
      action="Edit"
      actionLabel="Edit subagents"
      open={open}
      onToggle={onToggle}
    >
      <SubagentsCard agent={agent} />
    </ModelRow>
  )
}
