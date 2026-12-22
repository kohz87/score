import type { AgentDetail } from '@score/contract'
import { AGENT_SECTIONS, type AgentSectionId } from './agent-sections.ts'
import { sectionGap } from './engine-sections.ts'

/** A section the agent's engine lacks: its title and one plain line, in its usual place (RT-runtime.md 2.5). */
export function SectionGap({ agent, section }: { agent: AgentDetail; section: AgentSectionId }) {
  const line = sectionGap(agent, section)
  if (line === null) return null
  return (
    <section className="bold-agent-section" id={section} aria-labelledby={`${section}-title`}>
      <h2 id={`${section}-title`}>{AGENT_SECTIONS.find((item) => item.id === section)!.label}</h2>
      <p className="bold-agent-gap">{line}</p>
    </section>
  )
}
