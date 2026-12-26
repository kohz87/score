import type { AgentSummary } from '@score/contract'
import { Fragment } from 'react'
import { LoadProblem } from '../../components/LoadProblem.tsx'
import { RulesSection } from '../../routes/settings/RulesSection.tsx'
import { agentDisplayName } from '../bold-agents.ts'
import { useLooking } from '../home/looking-queries.ts'
import { BriefCard } from './BriefCard.tsx'
import { LookAroundCard } from './LookAroundCard.tsx'
import { MainAgentRules } from './MainAgentRules.tsx'
import { StartAnyway } from './StartAnyway.tsx'
import { TaskCheckCard } from './TaskCheckCard.tsx'
import { useMainRules } from './rules-queries.ts'
import './looking-cards.css'

/** Settings › Rules: what the main agent may do, when there is one, and the rules of the whole team. */
export function RulesPage({ agents }: { agents: AgentSummary[] }) {
  const { data, status, error, again } = useMainRules()
  const main = data?.main ?? null
  const looks = useLooking()
  const looking = looks.data?.main ?? null
  const agent = agents.find(({ id }) => id === main?.agentId)
  const name = main && (agent ? agentDisplayName(agent) : main.agentId)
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
          name={name ?? main.agentId}
          rules={main.rules}
          onChanged={again}
          afterOutside={
            <StartAnyway
              {...{ agents, name: name ?? main.agentId }}
              giver={main.agentId}
              choices={main.startAnyway}
              onChanged={again}
            />
          }
        />
      )}
      {main && looks.status === 'error' && !looks.data && (
        <LoadProblem
          error={looks.error}
          what="looking around and the morning brief"
          onRetry={() => void looks.again()}
        />
      )}
      {main && looking?.agentId === main.agentId && (
        <Fragment key={`looking-${main.agentId}`}>
          <LookAroundCard name={name ?? main.agentId} looking={looking} again={looks.again} />
          <BriefCard looking={looking} again={looks.again} />
        </Fragment>
      )}
      <RulesSection
        agents={agents}
        {...(main
          ? { heading: 'When the other agents ask you first', headingId: 'rules-of-the-team' }
          : { heading: 'Rules' })}
      />
      <TaskCheckCard />
    </>
  )
}
