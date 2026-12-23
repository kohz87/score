import type { AgentSummary } from '@score/contract'
import { useQuery } from '@tanstack/react-query'
import { LoadProblem } from '../../components/LoadProblem.tsx'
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
  const { data, error } = useQuery(typedBlockQuery(messageId, block))
  if (!data)
    return (
      <div className="bold-file-scroll">
        {error ? (
          <LoadProblem className="bold-file-note" error={error} what="this page" />
        ) : (
          <p className="bold-file-note" role="status">
            Loading…
          </p>
        )}
      </div>
    )
  const { agentId, kind, code } = data
  return (
    <DraftFile
      draft={{
        ...{ id: `typed:${messageId}/${block}`, agentId, at: '' },
        title: fileNameFor(kind === 'page' ? 'html' : 'svg', code),
        target: { kind: 'typed', messageId, block, code },
      }}
      agent={agents.find((agent) => agent.id === agentId)}
    />
  )
}
