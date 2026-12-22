import type { AgentDetail } from '@score/contract'
import { personaWords } from './persona-model.ts'
import { SectionGap } from './SectionGap.tsx'
import { WorkSection } from './WorkSection.tsx'

/**
 * The page of an agent on Score's own engine, until its editors come (RT.R2-13): what it is and runs on, as text; one
 * plain line for each section its engine lacks; its work. No control that would be refused.
 */
export function ScoreSections({
  agent,
  files,
  onCloseFiles,
  initialOpen,
}: {
  agent: AgentDetail
  files: { path: string | null } | null
  onCloseFiles: () => void
  initialOpen?: string
}) {
  return (
    <>
      <section
        className="bold-agent-section"
        id="agent-personality"
        aria-labelledby="agent-persona-title"
      >
        <h2 id="agent-persona-title">{personaWords(agent).title}</h2>
        <p className="bold-agent-gap">{agent.personality.excerpt || 'Nothing written yet.'}</p>
      </section>
      <section className="bold-agent-section" id="agent-model" aria-labelledby="agent-model-title">
        <h2 id="agent-model-title">Runs on</h2>
        <p className="bold-agent-gap">
          <b>{agent.model?.label ?? 'Model unavailable'}</b>
          {agent.model && ` · Through ${agent.model.via}.`}
          {agent.model?.fallback && ` If it’s unavailable: ${agent.model.fallback}.`}
        </p>
      </section>
      <SectionGap agent={agent} section="agent-safety" />
      <SectionGap agent={agent} section="agent-section-tools" />
      <SectionGap agent={agent} section="agent-memory-skills" />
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
