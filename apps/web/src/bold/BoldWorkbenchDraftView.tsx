import type { AgentSummary, Workbench } from '@score/contract'
import { Link } from 'react-router'
import { boldAgentWorkspaceLink } from './bold-links.ts'
import { AgentName } from './BoldWorkbenchAgentName.tsx'
import { FileBody } from './BoldWorkbenchFile.tsx'

export function DraftView({
  draft,
  agent,
}: {
  draft: Workbench['drafts'][number]
  agent: AgentSummary | undefined
}) {
  return (
    <article className="bold-bench-draft" data-draft={draft.id}>
      <header className="bold-bench-file-head">
        <div className="bold-bench-file-title">
          <span className="bold-bench-kicker">Draft</span>
          <h2>{draft.title}</h2>
        </div>
        <AgentName agent={agent} id={draft.agentId} />
      </header>
      <FileBody key={draft.id} draft={draft} />
      {draft.target.kind === 'workspace' && (
        <Link className="btn sm" to={boldAgentWorkspaceLink(draft.agentId, draft.target.path)}>
          Open in the workspace
        </Link>
      )}
    </article>
  )
}
