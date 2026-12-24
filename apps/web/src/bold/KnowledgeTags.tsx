import type { KnowledgeNoteSummary } from '@score/contract'
import { useMemo } from 'react'
import { folderOf } from '../routes/knowledge/knowledge-paths.ts'
import { NoteIcon } from './KnowledgeIcons.tsx'
import { tagCounts, withTag } from './knowledge-tree-model.ts'

/** The line over a list that stands in the place of the tree. */
export function ListHead({ children, onClear }: { children: string; onClear: () => void }) {
  return (
    <div className="bold-knowledge-found">
      <span role="status">{children}</span>
      <button type="button" onClick={onClear}>
        Show folders
      </button>
    </div>
  )
}

/** Every tag there is, under the tree. */
export function TagCloud({
  notes,
  tag,
  onTag,
}: {
  notes: readonly KnowledgeNoteSummary[]
  tag: string | null
  onTag: (tag: string | null) => void
}) {
  const tags = useMemo(() => tagCounts(notes), [notes])
  if (tags.length === 0) return null
  return (
    <section className="bold-knowledge-tags" aria-labelledby="bold-knowledge-tags">
      <h2 id="bold-knowledge-tags">Tags</h2>
      <div>
        {tags.map((item) => (
          <button
            key={item.tag}
            type="button"
            className={item.tag === tag ? 'is-on' : undefined}
            aria-pressed={item.tag === tag}
            aria-label={`#${item.tag}, ${item.count} ${item.count === 1 ? 'note' : 'notes'}`}
            onClick={() => onTag(item.tag === tag ? null : item.tag)}
          >
            #{item.tag} <span>{item.count}</span>
          </button>
        ))}
      </div>
    </section>
  )
}

/** The notes with one tag, from all folders. */
export function TaggedNotes({
  notes,
  tag,
  active,
  place,
  onOpen,
  onClear,
}: {
  notes: readonly KnowledgeNoteSummary[]
  tag: string
  active: string | null
  /** What the person calls a folder. */
  place: (folder: string) => string
  onOpen: (path: string) => void
  onClear: () => void
}) {
  const found = useMemo(() => withTag(notes, tag), [notes, tag])
  return (
    <section aria-label={`Notes with #${tag}`}>
      <ListHead onClear={onClear}>
        {`${found.length} ${found.length === 1 ? 'note' : 'notes'} with #${tag}`}
      </ListHead>
      {found.map((note) => (
        <button
          key={note.path}
          type="button"
          data-path={note.path}
          className={`bold-knowledge-row has-path${note.path === active ? ' is-on' : ''}`}
          aria-current={note.path === active ? 'page' : undefined}
          title={note.path}
          onClick={() => onOpen(note.path)}
        >
          <NoteIcon />
          <span className="bold-knowledge-title">
            {note.title}
            <span className="bold-knowledge-in">{place(folderOf(note.path))}</span>
          </span>
        </button>
      ))}
    </section>
  )
}
