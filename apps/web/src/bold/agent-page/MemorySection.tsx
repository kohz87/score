import type { AgentDetail } from '@score/contract'
import { LoadProblem } from '../../components/LoadProblem.tsx'
import { useMemory, useSkills } from '../../routes/team/agent-tab-queries.ts'
import { RemembersCard } from '../agent-more/RemembersCard.tsx'
import { SkillsCard } from '../agent-more/SkillsCard.tsx'
import { keepsOwnMemory, sectionGap } from './engine-sections.ts'
import { MemoryCard } from './MemoryCard.tsx'
import { OpenCard, useOpenState } from './OpenCard.tsx'

/** Memory and skills: what it remembers in short, with the way to Knowledge, and its skills, or one line for having none. */
export function MemorySection({
  agent,
  initialOpen,
}: {
  agent: AgentDetail
  initialOpen?: string
}) {
  const noSkills = sectionGap(agent, 'agent-memory-skills')
  return (
    <section
      className="bold-agent-section"
      id="agent-memory-skills"
      aria-labelledby="agent-memory-skills-title"
    >
      <h2 id="agent-memory-skills-title">Memory and skills</h2>
      <div className="bold-agent-pair">
        {keepsOwnMemory(agent) ? (
          <HermesMemory agent={agent} initialOpen={initialOpen} />
        ) : (
          <MemoryCard agent={agent} />
        )}
        {noSkills === null ? (
          <Skills agent={agent} initialOpen={initialOpen} />
        ) : (
          <p className="bold-agent-gap">{noSkills}</p>
        )}
      </div>
    </section>
  )
}

/** What an agent in Hermes remembers: Hermes keeps it, and Score shows its list. */
function HermesMemory({ agent, initialOpen }: { agent: AgentDetail; initialOpen?: string }) {
  const [memoryOpen, setMemoryOpen] = useOpenState(initialOpen === 'memory')
  const memory = useMemory(agent.id, '')
  const notes = memory.data?.pages.flatMap((page) => page.items) ?? []
  return (
    <OpenCard
      open={memoryOpen}
      onOpen={() => setMemoryOpen(true)}
      onClose={() => setMemoryOpen(false)}
      title={`Remembers${memory.isSuccess ? ` · ${notes.length}${memory.hasNextPage ? '+' : ''}` : ''}`}
      summary={
        memory.isPending ? (
          'Loading memory…'
        ) : memory.isError ? (
          <LoadProblem error={memory.error} what="what it remembers" gone="This agent is gone." />
        ) : notes.length ? (
          notes
            .slice(0, 3)
            .map((note) => note.text)
            .join(' · ')
        ) : (
          'Nothing remembered yet.'
        )
      }
      openLabel="Open memory"
      openName="Open memory"
    >
      <RemembersCard agent={agent} />
    </OpenCard>
  )
}

function Skills({ agent, initialOpen }: { agent: AgentDetail; initialOpen?: string }) {
  const [skillsOpen, setSkillsOpen] = useOpenState(initialOpen === 'skills')
  const skills = useSkills(agent.id)
  const items = skills.data ?? []
  const on = items.filter((skill) => skill.enabled)
  const off = items.filter((skill) => !skill.enabled)
  return (
    <OpenCard
      open={skillsOpen}
      onOpen={() => setSkillsOpen(true)}
      onClose={() => setSkillsOpen(false)}
      title={`Skills${skills.isSuccess ? ` · ${on.length}` : ''}`}
      summary={
        skills.isPending
          ? 'Loading skills…'
          : skills.isError
            ? 'Couldn’t load skills.'
            : items.length
              ? [
                  on.map((skill) => skill.name).join(', '),
                  off.length && `${off.map((skill) => skill.name).join(', ')} off`,
                ]
                  .filter(Boolean)
                  .join(' · ')
              : 'No skills yet.'
      }
      openLabel="Manage skills"
      openName="Manage skills"
    >
      <SkillsCard agent={agent} />
    </OpenCard>
  )
}
