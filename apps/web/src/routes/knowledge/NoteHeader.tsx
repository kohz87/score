import type { AgentSummary, KnowledgeNote } from '@score/contract'
import { noteDownloadHref } from './knowledge-export.ts'
import { useKnowledgeTree } from './knowledge-queries.ts'
import { isMemory } from './memory/memory-places.ts'
import { NoteTitle } from './NoteTitle.tsx'
import { KnowledgeMenu } from './KnowledgeMenu.tsx'
import type { NoteMode } from './note-mode.ts'
import type { Status } from './note-workspace-types.ts'

const MODES: readonly (readonly [NoteMode, string])[] = [
  ['edit', 'Edit'],
  ['split', 'Split'],
  ['read', 'Read'],
]

const STATUS: Record<Status, string> = {
  saved: 'Saved',
  saving: 'Saving…',
  dirty: 'Unsaved changes',
  error: 'Not saved',
}

export function NoteHeader({
  note,
  path,
  agents,
  status,
  mode,
  roomForSplit,
  onMode,
  onProperties,
  onShare,
  onMove,
  onDelete,
}: {
  note: KnowledgeNote
  path: string
  agents: readonly AgentSummary[]
  status: Status
  mode: NoteMode
  roomForSplit: boolean
  onMode: (mode: NoteMode) => void
  /** Given only while there is no room for the column with them. */
  onProperties?: (() => void) | undefined
  /** Given only while the row of tools, where Share stands, isn't there for it. */
  onShare?: () => void
  onMove: () => void
  onDelete: () => void
}) {
  const tree = useKnowledgeTree().data
  return (
    <header className="kn-note-head">
      <NoteTitle path={path} title={note.title} agents={agents} />
      <p className="kn-status" role="status" aria-live="polite">
        {STATUS[status]}
      </p>
      <div className="seg" role="group" aria-label="How the note is shown">
        {MODES.filter(([value]) => value !== 'split' || roomForSplit).map(([value, label]) => (
          <button
            key={value}
            type="button"
            className={mode === value ? 'on' : undefined}
            aria-pressed={mode === value}
            onClick={() => onMode(value)}
          >
            {label}
          </button>
        ))}
      </div>
      {onProperties && (
        <button type="button" className="kn-button" onClick={onProperties}>
          Properties
        </button>
      )}
      <KnowledgeMenu
        label="Note actions"
        name={`${note.title} actions`}
        head={note.title}
        items={[
          ...(onShare ? [{ label: 'Share to a chat', onPick: onShare }] : []),
          { label: 'Download', href: noteDownloadHref(path) },
          { label: 'Rename or move…', onPick: onMove },
          {
            label: isMemory(tree, path) ? 'Forget this note…' : 'Delete…',
            bad: true,
            onPick: onDelete,
          },
        ]}
      />
    </header>
  )
}
