import type { AgentSummary } from '@score/contract'
import { folderOf } from './knowledge-paths.ts'
import { useKnowledgeTree } from './knowledge-queries.ts'
import { placeLabel } from './memory/memory-places.ts'

/** The title of the open note or file, under the folder it is in (on a phone the way back to the tree says that). */
export function NoteTitle({
  path,
  title,
  agents,
}: {
  path: string
  title: string
  agents: readonly AgentSummary[]
}) {
  const tree = useKnowledgeTree().data
  return (
    <div className="kn-note-title">
      <p>{placeLabel(tree, agents, folderOf(path))}</p>
      <h2 tabIndex={-1} title={path}>
        {title}
      </h2>
    </div>
  )
}
