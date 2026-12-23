import type { AgentSummary, KnowledgeAuthor, KnowledgeNote } from '@score/contract'
import { Link } from 'react-router'
import { AgentGlyph } from '../../components/AgentGlyph.tsx'
import { folderOf, timeAgo } from './knowledge-paths.ts'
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

/** What the switch in Settings says; per note there is no switch. */
export function AgentReach({ allowed }: { allowed: boolean | undefined }) {
  if (allowed === undefined) return null
  return (
    <p className="kn-row">
      {allowed ? 'Agents may read and edit notes.' : 'Agents can’t see Knowledge.'}{' '}
      <Link to="/b/settings/system">Change</Link>
    </p>
  )
}

export type AgentUndo = {
  /** Missing while there is no version before the agent's. */
  onUndo?: () => void
  busy: boolean
  failed: boolean
  error: unknown
}

export function NoteAbout({
  note,
  agents,
  agentAccess,
  undo,
}: {
  note: KnowledgeNote
  agents: AgentSummary[]
  agentAccess: boolean | undefined
  undo: AgentUndo
}) {
  const byAgent = note.lastAuthor !== null && typeof note.lastAuthor === 'object'
  return (
    <section className="kn-panel" aria-labelledby="kn-about">
      <h3 id="kn-about">About</h3>
      <p className="kn-row">Folder: {folderOf(note.path) || 'top level'}</p>
      <p className="kn-row" data-testid={byAgent ? 'agent-edit' : undefined}>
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
      </p>
      {!note.versioned && (
        <p className="kn-row">
          <span className="kn-type-badge" data-testid="not-in-history">
            Not kept in history
          </span>
        </p>
      )}
      <AgentReach allowed={agentAccess} />
    </section>
  )
}
