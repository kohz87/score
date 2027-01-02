import { drawnTitle, type AgentSummary } from '@score/contract'
import { useQuery } from '@tanstack/react-query'
import { LoadProblem } from '../../components/LoadProblem.tsx'
import { DiagramError, diagramQuery } from '../../routes/chat/diagrams.ts'
import { fileNameFor, typedBlockQuery } from '../../routes/chat/typed-code.ts'
import { DraftFile } from '../BoldWorkbenchFile.tsx'
import { typedTarget } from './files-model.ts'

/** A page or a drawing that stands in a message, in the panel (RT.U1-21): shown exactly as a file of its kind. */
export function TypedBlockFile({ name, agents }: { name: string | null; agents: AgentSummary[] }) {
  const target = typedTarget(name)
  return target ? (
    <Found key={name} {...target} agents={agents} />
  ) : (
    <div className="bold-file-scroll">
      <p className="bold-file-note" role="alert">
        This link names no page of the chat.
      </p>
    </div>
  )
}

function Found({
  messageId,
  block,
  agents,
}: {
  messageId: string
  block: number
  agents: AgentSummary[]
}) {
  const { data, error: failure } = useQuery(typedBlockQuery(messageId, block))
  const isDiagram = data?.kind === 'diagram'
  const diagram = useQuery({ ...diagramQuery(data?.code ?? '', false), enabled: isDiagram })
  const error = failure ?? diagram.error
  if (!data || (isDiagram && !diagram.data))
    return (
      <div className="bold-file-scroll">
        {error instanceof DiagramError ? (
          <p className="bold-file-note" role="status">
            This diagram can’t be drawn. Its code is in the chat.
          </p>
        ) : error ? (
          <LoadProblem className="bold-file-note" error={error} what="this page" />
        ) : (
          <p className="bold-file-note" role="status">
            Loading…
          </p>
        )}
      </div>
    )
  const { agentId, kind } = data
  const code = diagram.data?.svg ?? data.code
  const title = isDiagram ? drawnTitle('diagram', data.code) : undefined
  return (
    <DraftFile
      draft={{
        ...{ id: `typed:${messageId}/${block}`, agentId, at: '' },
        title: fileNameFor(kind === 'page' ? 'html' : 'svg', code, title),
        target: { kind: 'typed', messageId, block, code, isDiagram },
      }}
      agent={agents.find((agent) => agent.id === agentId)}
    />
  )
}
