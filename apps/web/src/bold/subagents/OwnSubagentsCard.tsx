import type { AgentDetail } from '@score/contract'
import { useId } from 'react'
import { MoreCard, Fail, problem } from '../agent-more/MoreCard.tsx'
import { agentDisplayName } from '../bold-agents.ts'
import { useAgentSubagents, useSaveAgentSubagents } from './subagent-queries.ts'
import '../long-work/long-work.css'

/** "Own sub-agents" of a coding agent (decision 245): the same setting as in Runs on, as one switch beside its tools. */
export function OwnSubagentsCard({ agent }: { agent: AgentDetail }) {
  const { data, isError } = useAgentSubagents(agent.id)
  const save = useSaveAgentSubagents(agent.id)
  const id = useId()
  return (
    <MoreCard id="agent-own-subagents" title="Own sub-agents" protectedKind="flex">
      {isError ? (
        <Fail>Couldn’t load the subagent settings.</Fail>
      ) : data?.control === 'none' ? (
        <p className="small muted">Score can’t turn them off for this agent yet.</p>
      ) : (
        <>
          <label className="bold-lw-row">
            <b>May split up its work</b>
            <input
              type="checkbox"
              role="switch"
              className="bold-lw-switch"
              aria-describedby={id}
              checked={data?.enabled ?? false}
              disabled={!data || save.isPending}
              onChange={(event) => save.mutate({ enabled: event.target.checked })}
            />
          </label>
          <p id={id} className="small muted">
            They have no more access than {agentDisplayName(agent)}.
          </p>
        </>
      )}
      {save.isError && <Fail>{problem(save.error, 'Couldn’t save this. Try again.')}</Fail>}
    </MoreCard>
  )
}
