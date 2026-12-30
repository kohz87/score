import { isPersonalRuntime, type AgentDetail } from '@score/contract'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useState, type ReactNode } from 'react'
import { useLocation } from 'react-router'
import { LongWorkCard } from '../long-work/LongWorkCard.tsx'
import { EffortChatsCard } from '../efforts/EffortChatsCard.tsx'
import { ModelChatsCard } from '../models/ModelChatsCard.tsx'
import { codingAgentsQuery } from '../../routes/team/coding-agent-queries.ts'
import { CodingAccessCard } from '../../routes/team/CodingAccessCard.tsx'
import { CodingAlerts } from '../../routes/team/CodingAlerts.tsx'
import { CodingFacts } from '../../routes/team/CodingFacts.tsx'
import { CodingModelCard } from '../../routes/team/CodingModelCard.tsx'
import { CodingPersonality } from '../../routes/team/CodingPersonality.tsx'
import { AgentQuota } from '../../routes/team/QuotaMeters.tsx'
import { turnedOffReason } from '../../routes/team/turned-off.ts'
import { PERSONAL_WORDS } from '../providers/personal-programs.ts'
import { CommandsCard } from './CommandsCard.tsx'
import { hashTarget, scrollToTarget } from './agent-sections.ts'
import { EngineChange } from './EngineChange.tsx'
import { changeableEngine } from './engine-change-model.ts'
import { MemorySection } from './MemorySection.tsx'
import { PartRow } from '../parts/PartRow.tsx'
import { SubagentsRow } from './SubagentsRow.tsx'
import { ToolsSection } from './ToolsSection.tsx'
import { WorkSection } from './WorkSection.tsx'

/**
 * A coding agent's sections: the same menu as a Hermes agent's, with one line for the skills it
 * lacks, and no plugins, channels or schedules. Removing it goes through the page's one Remove flow.
 */
export function CodingSections({
  agent,
  menu,
  files,
  onCloseFiles,
  initialOpen,
}: {
  agent: AgentDetail
  /** The row of links, after Profile and Runs on. */
  menu: ReactNode
  files: { path: string | null } | null
  onCloseFiles: () => void
  initialOpen?: string
}) {
  const queryClient = useQueryClient()
  const list = useQuery(codingAgentsQuery)
  const [subagentsOpen, setSubagentsOpen] = useState(initialOpen === 'subagents')
  const coding = list.data?.find((item) => item.id === agent.id)
  // The page scrolls to a link's section when the agent is read, and these sections come after that: once more here.
  const { hash } = useLocation()
  const shown = Boolean(coding)
  useEffect(() => {
    const target = shown && hashTarget(hash)
    if (target) scrollToTarget(target.id)
  }, [shown]) // eslint-disable-line react-hooks/exhaustive-deps -- a later hash is the page's own
  if (list.isPending) return <p role="status">Loading…</p>
  if (!coding)
    return (
      <section className="team-card" role="alert">
        <p>This coding agent is no longer available.</p>
      </section>
    )
  const changed = () => {
    void queryClient.invalidateQueries({ queryKey: ['coding'] })
    void queryClient.invalidateQueries({ queryKey: ['team'] })
  }
  // A turned-off engine (RT.E1) takes no turn: its model, access level and quota are not offered.
  const turnedOff = turnedOffReason(coding) !== null
  const engine = changeableEngine(agent)
  return (
    <div className="bold-coding">
      <div id="agent-personality" className="bold-agent-section">
        {/* Keyed by the agent, not the stored text: a refresh must not unmount an open editor. */}
        <CodingPersonality
          key={coding.id}
          coding={coding}
          onChanged={changed}
          facts={<CodingFacts coding={coding} />}
        />
        <CodingAlerts coding={coding} />
      </div>
      {!turnedOff && (
        <>
          <div id="agent-model" className="bold-agent-section">
            <CodingModelCard
              key={`model:${coding.model ?? ''}:${coding.effort ?? ''}:${coding.advisorModel ?? ''}`}
              coding={coding}
              onChanged={changed}
            />
            <div className="bold-rows" data-more>
              {engine && (
                <PartRow label="Engine">
                  <EngineChange agent={agent} from={engine} />
                </PartRow>
              )}
              {isPersonalRuntime(coding.runtime) && (
                <PartRow label="Engine">
                  {PERSONAL_WORDS[coding.runtime].label}
                  <span className="small muted bold-row-note">
                    This can’t be changed. For another engine, add a new agent.
                  </span>
                </PartRow>
              )}
              <SubagentsRow
                agent={agent}
                open={subagentsOpen}
                onToggle={() => setSubagentsOpen(!subagentsOpen)}
              />
            </div>
            <ModelChatsCard agentId={agent.id} own={agent.model?.id} />
            <EffortChatsCard agentId={agent.id} />
          </div>
          {menu}
          <section className="bold-agent-section" id="agent-safety" aria-labelledby="coding-safety">
            <h2 id="coding-safety">Safety</h2>
            <div className="bold-agent-tiles bold-agent-tiles-3">
              <section className="team-card" aria-labelledby="coding-limits" data-protected="block">
                <h2 id="coding-limits">Limits left</h2>
                <AgentQuota
                  agentId={coding.id}
                  runtime={coding.runtime}
                  floor={coding.quotaFloorPercent}
                />
              </section>
              <CodingAccessCard
                key={`access:${coding.permission}:${coding.quotaFloorPercent}`}
                coding={coding}
                onChanged={changed}
              />
              <LongWorkCard agent={agent} />
              {coding.box && <CommandsCard coding={coding} box={coding.box} onChanged={changed} />}
            </div>
          </section>
        </>
      )}
      {turnedOff && menu}
      <ToolsSection agent={agent} coding />
      {!turnedOff && <MemorySection agent={agent} initialOpen={initialOpen} />}
      <WorkSection
        agent={agent}
        coding
        files={files}
        onCloseFiles={onCloseFiles}
        initialOpen={initialOpen}
      />
    </div>
  )
}
