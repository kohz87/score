import type { AgentDetail } from '@score/contract'
import { useState, type ReactNode } from 'react'
import { LoadProblem } from '../../components/LoadProblem.tsx'
import { AgentConnectorsSection } from './AgentConnectorsSection.tsx'
import { agentCan, sectionGap } from './engine-sections.ts'
import { MemorySection } from './MemorySection.tsx'
import { personaWords } from './persona-model.ts'
import { useProfile } from './profile-queries.ts'
import { RunsOnScoreCard } from './RunsOnScoreCard.tsx'
import { ScoreProfileCard } from './ScoreProfileCard.tsx'
import { ScreenSwitch } from './ScreenSwitch.tsx'
import { WebSearchSwitch } from './WebSearchSwitch.tsx'
import { ScoreSafetySection } from './ScoreSafetySection.tsx'
import { SectionGap } from './SectionGap.tsx'
import { SubagentsRow } from './SubagentsRow.tsx'
import { WorkSection } from './WorkSection.tsx'

/**
 * The page of an agent on Score's own engine: its texts and what it runs on, editable; one plain line for each section its
 * engine lacks; its work. No control that would be refused. Until its profile is read, what the list says of it is text.
 */
export function ScoreSections({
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
  const profile = useProfile(agent.id)
  const [subagents, setSubagents] = useState(initialOpen === 'subagents')
  return (
    <>
      <section
        className="bold-agent-section"
        id="agent-personality"
        aria-labelledby="agent-persona-title"
      >
        <h2 id="agent-persona-title">{personaWords(agent).title}</h2>
        {profile.data ? (
          <ScoreProfileCard profile={profile.data} />
        ) : (
          // Without pairing the text is left out, which isn't the same as none.
          !agent.needsPairing && (
            <p className="bold-agent-gap">{agent.personality.excerpt || 'Nothing written yet.'}</p>
          )
        )}
        {profile.isError && !profile.data && (
          <LoadProblem
            error={profile.error}
            what="this agent’s profile"
            gone="This agent is gone."
            onRetry={() => void profile.refetch()}
          />
        )}
      </section>
      <section className="bold-agent-section" id="agent-model" aria-labelledby="agent-model-title">
        <h2 id="agent-model-title">Runs on</h2>
        {profile.data ? (
          <RunsOnScoreCard agent={agent} profile={profile.data} initialOpen={initialOpen} />
        ) : (
          <>
            <p className="bold-agent-gap">
              <b>{agent.model?.label ?? 'Model unavailable'}</b>
              {agent.model && ` · Through ${agent.model.via}.`}
              {agent.model?.fallback && ` If it’s unavailable: ${agent.model.fallback}.`}
            </p>
            {!profile.isLoading && agentCan(agent, 'subagents') && (
              // Its helpers are no part of the profile: they can be set when it can’t be read.
              <div className="bold-rows">
                <SubagentsRow
                  agent={agent}
                  open={subagents}
                  onToggle={() => setSubagents(!subagents)}
                />
              </div>
            )}
          </>
        )}
      </section>
      {menu}
      <ScoreSafetySection agent={agent} profile={profile.data} initialOpen={initialOpen} />
      <AgentConnectorsSection agent={agent}>
        {profile.data && agentCan(agent, 'screen') && (
          <ScreenSwitch agent={agent} profile={profile.data} />
        )}
        {profile.data && <WebSearchSwitch agent={agent} profile={profile.data} />}
      </AgentConnectorsSection>
      {sectionGap(agent, 'agent-memory-skills') === null ? (
        <MemorySection agent={agent} initialOpen={initialOpen} />
      ) : (
        <SectionGap agent={agent} section="agent-memory-skills" />
      )}
      <WorkSection
        agent={agent}
        coding
        files={files}
        onCloseFiles={onCloseFiles}
        initialOpen={initialOpen}
      />
    </>
  )
}
