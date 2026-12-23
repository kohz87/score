import type { KnowledgeTree } from '@score/contract'
import type { UseQueryResult } from '@tanstack/react-query'
import { useMemo, useState } from 'react'
import { KnowledgeMenu } from '../routes/knowledge/KnowledgeMenu.tsx'
import { baseName } from '../routes/knowledge/knowledge-paths.ts'
import { FileIcon, NoteIcon } from './KnowledgeIcons.tsx'
import { chipRows, DOCUMENTS, filesInDrag, folderChain, listEntries } from './bold-library-model.ts'

/** Beyond this many top folders the rest wait behind a chip, so the notes stay in sight. */
const TOP_SHOWN = 8

/** The folders as chips: everything, the top folders, the uploaded files; the chosen folder's own folders below it. */
export function FolderChips({
  tree,
  folder,
  dropTarget,
  onFolder,
  onDropTarget,
  onDragging,
  onUpload,
  onRename,
  onDelete,
}: {
  tree: KnowledgeTree | undefined
  folder: string
  dropTarget: string | null
  onFolder: (next: string) => void
  onDropTarget: (folder: string | null) => void
  onDragging: (dragging: boolean) => void
  onUpload: (files: File[], folder: string) => void
  onRename: (folder: string) => void
  onDelete: (folder: string) => void
}) {
  const [all, setAll] = useState(false)
  const chain = folder === DOCUMENTS ? [] : folderChain(folder)
  const [top = [], ...deeper] = useMemo(() => chipRows(tree?.folders ?? [], folder), [tree, folder])
  const shownTop = all ? top : top.filter((item, index) => index < TOP_SHOWN || item === chain[0])
  const chip = (value: string, label: string) => {
    const on = folder === value
    const real = value !== '' && value !== DOCUMENTS
    return (
      <span
        key={value || 'all'}
        className={`bold-knowledge-frow${on ? ' is-on' : ''}${chain.includes(value) ? ' is-path' : ''}${dropTarget === value ? ' is-drop' : ''}`}
        {...(real && {
          onDragOver: (event) => {
            if (!filesInDrag(event)) return
            event.preventDefault()
            event.stopPropagation()
            onDragging(true)
            onDropTarget(value)
          },
          onDragLeave: (event) => {
            if (event.currentTarget.contains(event.relatedTarget as Node | null)) return
            onDropTarget(null)
          },
          onDrop: (event) => {
            if (!filesInDrag(event)) return
            event.preventDefault()
            event.stopPropagation()
            onUpload([...event.dataTransfer.files], value)
          },
        })}
      >
        <button
          type="button"
          className="bold-knowledge-folder"
          aria-pressed={on}
          title={real ? value : undefined}
          onClick={() => onFolder(value)}
        >
          {label}
        </button>
        {/* Only the chosen folder carries its ⋯: one on every chip would drown the names. */}
        {on && real && (
          <KnowledgeMenu
            label={`Folder actions for ${label}`}
            name={`${label} actions`}
            head={label}
            items={[
              { label: 'Rename…', onPick: () => onRename(value) },
              { label: 'Move to…', onPick: () => onRename(value) },
              { label: 'Delete…', bad: true, onPick: () => onDelete(value) },
            ]}
          />
        )}
      </span>
    )
  }
  return (
    <div className="bold-knowledge-folders" role="group" aria-label="Folders">
      <div className="bold-knowledge-chips">
        {chip('', 'All')}
        {shownTop.map((item) => chip(item, item))}
        {(tree?.documents.length ?? 0) > 0 && chip(DOCUMENTS, 'Files')}
        {shownTop.length < top.length && (
          <button type="button" className="bold-knowledge-morefolders" onClick={() => setAll(true)}>
            {top.length - shownTop.length} more
          </button>
        )}
      </div>
      {deeper.map((row, index) => (
        <div
          key={chain[index]}
          className="bold-knowledge-chips is-inside"
          role="group"
          aria-label={`Inside ${row[0]!.split('/').slice(0, -1).join('/')}`}
        >
          {row.map((item) => chip(item, baseName(item)))}
        </div>
      ))}
    </div>
  )
}

/** One line per note or file of the chosen folder, newest first. */
export function PageList({
  tree,
  folder,
  active,
  onOpen,
}: {
  tree: UseQueryResult<KnowledgeTree>
  folder: string
  active: string | null
  onOpen: (path: string) => void
}) {
  const entries = useMemo(
    () => (tree.data ? listEntries(tree.data, folder) : []),
    [tree.data, folder],
  )
  return (
    <div className="bold-knowledge-list">
      {tree.isPending && <p role="status">Loading notes…</p>}
      {tree.isError && <p role="alert">Couldn’t load the notes.</p>}
      {tree.data && entries.length === 0 && (
        <p className="bold-library-empty-list">
          {tree.data.notes.length === 0 && tree.data.documents.length === 0
            ? 'No notes yet. Start one, or add a file.'
            : 'Nothing in here yet.'}
        </p>
      )}
      {entries.map((entry) => (
        <button
          key={entry.path}
          data-path={entry.path}
          type="button"
          className={`bold-knowledge-row${active === entry.path ? ' is-on' : ''}`}
          aria-current={active === entry.path ? 'page' : undefined}
          title={entry.path}
          onClick={() => onOpen(entry.path)}
        >
          {entry.document ? <FileIcon /> : <NoteIcon />}
          <span className="bold-knowledge-title">{entry.title}</span>
          {entry.folder && <span className="bold-knowledge-in">{entry.folder}</span>}
        </button>
      ))}
    </div>
  )
}
