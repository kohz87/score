import type { AgentSummary, KnowledgeNote } from '@score/contract'
import { useState, type ReactNode } from 'react'
import { Link } from 'react-router'
import { KnowledgeSide } from './KnowledgeSide.tsx'
import { NoteChanged, type AgentUndo } from './NoteAbout.tsx'
import { NoteFold } from './NoteFold.tsx'
import { NoteHistory } from './NoteHistory.tsx'
import { noteUrl } from './knowledge-paths.ts'
import { PropertiesCard } from './PropertiesCard.tsx'

function LinksInNote({
  note,
  pathLink,
  onCreate,
}: {
  note: KnowledgeNote
  pathLink: (path: string, children: ReactNode) => ReactNode
  onCreate: (target: string) => void
}) {
  // A link that leads nowhere is something to act on, so the card starts open for it.
  const [open, setOpen] = useState<boolean | null>(null)
  const shown = open ?? note.links.some((link) => link.path === null)
  return (
    <NoteFold
      title="Links in this note"
      count={note.links.length}
      open={shown}
      onToggle={() => setOpen(!shown)}
    >
      {note.links.length === 0 ? (
        <p className="kn-muted">None.</p>
      ) : (
        <ul>
          {note.links.map((link) => (
            <li key={link.target}>
              {link.path ? (
                pathLink(link.path, link.target)
              ) : (
                <>
                  <span className="kn-missing">{link.target}</span>{' '}
                  <span className="kn-muted">missing</span>{' '}
                  <button
                    type="button"
                    className="kn-link-button"
                    onClick={() => onCreate(link.target)}
                  >
                    Create<span className="kn-sr"> {link.target}</span>
                  </button>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
    </NoteFold>
  )
}

/** What else stands at the top of the note, for other programs; Score only shows it. */
function OtherProperties({ frontmatter }: { frontmatter: Record<string, unknown> }) {
  const [open, setOpen] = useState(false)
  const entries = Object.entries(frontmatter).filter(([key]) => key !== 'tags')
  if (entries.length === 0) return null
  return (
    <NoteFold
      title="Other properties"
      count={entries.length}
      open={open}
      onToggle={() => setOpen(!open)}
    >
      <dl className="kn-props">
        {entries.map(([key, value]) => (
          <div key={key}>
            <dt>{key}</dt>
            <dd>{typeof value === 'string' ? value : JSON.stringify(value)}</dd>
          </div>
        ))}
      </dl>
    </NoteFold>
  )
}

/** The right column: Properties, Linked from and Used in as in the prototype, then the rest folded to its titles. */
export function NotePanels({
  note,
  currentBody,
  agents,
  agentAccess,
  undo,
  usedIn,
  fits,
  open,
  onClose,
  onFolder,
  onTag,
  onDelete,
  onOpenPath,
  onRestored,
  onCreate,
}: {
  note: KnowledgeNote
  currentBody: string
  agents: AgentSummary[]
  agentAccess: boolean | undefined
  undo: AgentUndo
  usedIn?: ReactNode
  /** Whether the page has room for the column; else it is a sheet, shown while `open`. */
  fits: boolean
  open: boolean
  onClose: () => void
  onFolder: (folder: string) => void
  onTag?: ((tag: string) => void) | undefined
  onDelete: () => void
  onOpenPath?: (path: string) => void
  onRestored: () => void
  onCreate: (target: string) => void
}) {
  const pathLink = (path: string, children: ReactNode) =>
    onOpenPath ? (
      <button type="button" className="kn-link-button" onClick={() => onOpenPath(path)}>
        {children}
      </button>
    ) : (
      <Link to={noteUrl(path)}>{children}</Link>
    )
  return (
    <KnowledgeSide label="Note details" fits={fits} open={open} onClose={onClose}>
      <PropertiesCard
        path={note.path}
        tags={note.tags}
        access={note.access}
        agentAccess={agentAccess}
        changed={<NoteChanged note={note} agents={agents} undo={undo} />}
        onFolder={onFolder}
        onTag={onTag}
      />
      <section className="kn-panel" aria-labelledby="kn-backlinks">
        <h3 id="kn-backlinks">Linked from</h3>
        {note.backlinks.length === 0 ? (
          <p className="kn-muted">Nothing links here.</p>
        ) : (
          <ul>
            {note.backlinks.map((link) => (
              <li key={link.path}>{pathLink(link.path, link.title || link.path)}</li>
            ))}
          </ul>
        )}
      </section>
      {usedIn}
      <LinksInNote key={`links:${note.path}`} note={note} pathLink={pathLink} onCreate={onCreate} />
      <OtherProperties frontmatter={note.frontmatter} />
      <NoteHistory
        key={note.path}
        path={note.path}
        versioned={note.versioned}
        currentBody={currentBody}
        agents={agents}
        onRestored={onRestored}
      />
      <button type="button" className="kn-side-delete" onClick={onDelete}>
        Delete this note
      </button>
    </KnowledgeSide>
  )
}
