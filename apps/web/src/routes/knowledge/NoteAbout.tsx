import type { AgentSummary, KnowledgeAuthor, KnowledgeNote } from '@score/contract'
import { AgentGlyph } from '../../components/AgentGlyph.tsx'
import { timeAgo } from './knowledge-paths.ts'
import { knowledgeFailure } from './knowledge-queries.ts'

export function AuthorLabel({
  author,
  agents,
}: {
  author: KnowledgeAuthor | null
  agents: AgentSummary[]
}) {
  if (author === null) return null
  if (author === 'you') return <>You</>
  if (author === 'outside') return <>An outside edit</>
  const agent = agents.find((a) => a.id === author.agentId)
  return (
    <span className="kn-author">
      {agent && <AgentGlyph agent={agent} size="xs" decorative />}
      {agent?.name ?? author.agentId}
    </span>
  )
}

/** "Edited by lead · 3 d ago": the one wording for who last touched a note or a file. */
export function EditedBy({
  author,
  mtime,
  agents,
}: {
  author: KnowledgeAuthor | null
  mtime: string
  agents: AgentSummary[]
}) {
  return (
    <>
      {author === 'outside' ? (
        'Edited outside Score'
      ) : author ? (
        <>
          Edited by <AuthorLabel author={author} agents={agents} />
        </>
      ) : (
        'Author not recorded'
      )}{' '}
      · {timeAgo(mtime)}
    </>
  )
}

export type AgentUndo = {
  /** Missing while there is no version before the agent's. */
  onUndo?: () => void
  busy: boolean
  failed: boolean
  error: unknown
}

/** Who changed the note last, with the way back from an agent's change. */
export function NoteChanged({
  note,
  agents,
  undo,
}: {
  note: KnowledgeNote
  agents: AgentSummary[]
  undo: AgentUndo
}) {
  const byAgent = note.lastAuthor !== null && typeof note.lastAuthor === 'object'
  return (
    <>
      <span data-testid={byAgent ? 'agent-edit' : undefined}>
        <EditedBy author={note.lastAuthor} mtime={note.mtime} agents={agents} />
        {byAgent && undo.onUndo && (
          <>
            {' '}
            <button
              type="button"
              className="kn-link-button"
              disabled={undo.busy}
              onClick={undo.onUndo}
            >
              Undo this change
            </button>
          </>
        )}
        {byAgent && undo.failed && (
          <span role="alert"> {knowledgeFailure(undo.error, 'undo it')}</span>
        )}
      </span>
      {!note.versioned && (
        <span className="kn-type-badge" data-testid="not-in-history">
          Not kept in history
        </span>
      )}
    </>
  )
}
