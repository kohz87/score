import type { AgentSummary } from '@score/contract'
import { LoadProblem } from '../../components/LoadProblem.tsx'
import { RulesSection } from '../../routes/settings/RulesSection.tsx'
import { agentDisplayName } from '../bold-agents.ts'
import { MainAgentRules } from './MainAgentRules.tsx'
import { useMainRules } from './rules-queries.ts'

/** Settings › Rules: what the main agent may do, when there is one, and the rules of the whole team. */
export function RulesPage({ agents }: { agents: AgentSummary[] }) {
  const { data, status, error, again } = useMainRules()
  const main = data?.main ?? null
  const agent = agents.find(({ id }) => id === main?.agentId)
  return (
    <>
      {main && <h2 id="settings-rules">Rules</h2>}
      {status === 'error' && !data && (
        <LoadProblem
          error={error}
          what="the rules of your main agent"
          onRetry={() => void again()}
        />
      )}
      {main && (
        <MainAgentRules
          key={main.agentId}
          agentId={main.agentId}
          name={agent ? agentDisplayName(agent) : main.agentId}
          rules={main.rules}
          onChanged={again}
        />
      )}
      <RulesSection
        agents={agents}
        {...(main
          ? { heading: 'When the other agents ask you first', headingId: 'rules-of-the-team' }
          : { heading: 'Rules' })}
      />
    </>
  )
}
