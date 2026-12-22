import { useState } from 'react'
import type { AgentDetail } from '@score/contract'
import { AgentFiles } from '../../routes/team/AgentFiles.tsx'
import type { AgentFileName } from '../../routes/team/file-queries.ts'

/** Persona (mock-up 26, RT.U1-7): one section, its heading and the two texts, Persona and Instructions, on one row. */
export function PersonalitySection({ agent }: { agent: AgentDetail }) {
  const [file, setFile] = useState<AgentFileName>('SOUL.md')
  return (
    <section
      className="bold-agent-section"
      id="agent-personality"
      aria-labelledby="team-files-heading"
    >
      <AgentFiles agent={agent} file={file} onFile={setFile} />
    </section>
  )
}
