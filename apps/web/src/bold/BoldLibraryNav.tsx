import type { AgentSummary, KnowledgeTree as Tree } from '@score/contract'
import { useRef } from 'react'
import { ACCEPT_FILES } from '../routes/knowledge/knowledge-files.ts'
import { KnowledgeMenu } from '../routes/knowledge/KnowledgeMenu.tsx'
import {
  isMemory,
  isMemoryRoot,
  MEMORY,
  placeLabel,
  readerOf,
} from '../routes/knowledge/memory/memory-places.ts'
import type { useKnowledgeTree, useSearch } from '../routes/knowledge/knowledge-queries.ts'
import { PlusIcon, SearchIcon, UploadIcon } from './BoldIcons.tsx'
import { SearchResults } from './BoldLibrarySearchResults.tsx'
import type { Dialog, ExportRequest } from './bold-library-model.ts'
import { KnowledgeNotice } from './KnowledgeNotice.tsx'
import { TagCloud, TaggedNotes } from './KnowledgeTags.tsx'
import { KnowledgeTree } from './KnowledgeTree.tsx'
import type { FolderRow } from './knowledge-tree-model.ts'
import type { TreeDrag } from './use-tree-drag.ts'
import type { OpenFolders } from './use-open-folders.ts'

const INBOX = /^inbox$/i

/** The page's one list column: search, the ways to add something, the tree of folders, and the tags. */
export function BoldLibraryNav({
  active,
  agents,
  debounced,
  drag,
  flowBusy,
  folder,
  folders,
  notice,
  onDialog,
  onDismissNotice,
  onExport,
  onFiles,
  onFolder,
  onOpen,
  onQueryChange,
  onTag,
  onUpload,
  query,
  reading,
  search,
  tag,
  tree,
}: {
  /** The open note or file; null while the Files view is on. */
  active: string | null
  agents: readonly AgentSummary[]
  debounced: string
  drag: TreeDrag
  flowBusy: boolean
  /** The chosen folder ('' = the top level): what is new goes there. */
  folder: string
  folders: OpenFolders
  /** Shown here only while the note, where it stands otherwise, isn't in sight. */
  notice: string | null
  onDialog: (dialog: Dialog) => void
  onDismissNotice: () => void
  onExport: (request: ExportRequest) => void
  onFiles: () => void
  onFolder: (folder: string) => void
  onOpen: (path: string) => void
  onQueryChange: (query: string) => void
  onTag: (tag: string | null) => void
  onUpload: (files: File[], folder: string) => void
  query: string
  reading: boolean
  search: ReturnType<typeof useSearch>
  /** The pressed tag: its notes stand in the place of the tree. */
  tag: string | null
  tree: ReturnType<typeof useKnowledgeTree>
}) {
  const uploadInput = useRef<HTMLInputElement>(null)
  // An agent's folder takes notes only. What goes into Memory itself is no agent's memory, so nothing is offered to go there.
  const forNotes = folder === MEMORY ? '' : folder
  const forFiles = folder === MEMORY || isMemory(tree.data, folder) ? '' : folder
  const isKept = (path: string) => isMemoryRoot(path) || isMemory(tree.data, path)
  const where = (place: string) => (place === '' ? '' : ` in ${place}`)
  const newNote = (parent: string) => onDialog({ kind: 'new', initial: parent ? `${parent}/` : '' })
  const menuOf = (row: FolderRow, data: Tree) => {
    const notes = data.notes.filter((note) => note.path.startsWith(`${row.path}/`)).length
    const files = row.count - notes
    const what = [
      notes > 0 && `${notes} ${notes === 1 ? 'note' : 'notes'}`,
      files > 0 && `${files} ${files === 1 ? 'file' : 'files'}`,
    ].filter(Boolean)
    const exports = {
      label: 'Export…',
      onPick: () => onExport({ request: { folder: row.path }, heading: `Export ${row.name}` }),
    }
    if (isKept(row.path)) {
      const reader = readerOf(data, agents, row.path)
      const keeps = reader ? reader.name : 'what agents remember'
      const said = `Score keeps this folder for ${keeps}. It can’t be renamed or deleted.`
      return [
        ...(reader ? [{ label: 'New note inside…', onPick: () => newNote(row.path) }] : []),
        ...(row.count > 0 ? [exports] : []),
        { label: said, said: true as const },
      ]
    }
    return [
      { label: 'New note inside…', onPick: () => newNote(row.path) },
      {
        label: 'New folder inside…',
        onPick: () => onDialog({ kind: 'folder', parent: row.path, fromNav: true }),
      },
      { label: 'Rename…', onPick: () => onDialog({ kind: 'folder-move', path: row.path }) },
      { label: 'Move to…', onPick: () => onDialog({ kind: 'folder-move', path: row.path }) },
      exports,
      {
        label:
          what.length > 0 && !INBOX.test(row.path)
            ? `Delete, and move its ${what.join(' and ')} to Inbox…`
            : 'Delete…',
        bad: true,
        onPick: () => onDialog({ kind: 'folder-delete', path: row.path }),
      },
    ]
  }
  return (
    <nav className="bold-library-nav" aria-label="Library notes" hidden={reading}>
      <h1 className="bold-knowledge-h1">Knowledge</h1>
      <KnowledgeNotice notice={notice} onDismiss={onDismissNotice} />
      <label className="bold-library-search">
        <SearchIcon size={14} />
        <span className="kn-sr">Search notes and tags</span>
        <input
          type="search"
          placeholder="Search notes and tags"
          value={query}
          onChange={(event) => onQueryChange(event.target.value)}
        />
      </label>
      <div className="bold-library-tools">
        <button
          type="button"
          aria-label={`New note${where(forNotes)}`}
          onClick={() => newNote(forNotes)}
        >
          <PlusIcon size={14} /> Note
        </button>
        <button
          type="button"
          aria-label={`New folder${where(forFiles)}`}
          onClick={() => onDialog({ kind: 'folder', parent: forFiles, fromNav: true })}
        >
          <PlusIcon size={14} /> Folder
        </button>
        <input
          ref={uploadInput}
          type="file"
          multiple
          hidden
          accept={ACCEPT_FILES}
          aria-label="Choose files to upload to the Library"
          onChange={(event) => {
            const files = [...(event.target.files ?? [])]
            event.target.value = ''
            onUpload(files, forFiles)
          }}
        />
        <button
          type="button"
          aria-label={flowBusy ? 'Uploading files' : `Add file${where(forFiles)}`}
          disabled={flowBusy}
          onClick={() => uploadInput.current?.click()}
        >
          <UploadIcon size={14} /> File
        </button>
        <KnowledgeMenu
          label="More for Knowledge"
          name="Knowledge actions"
          head="Knowledge"
          items={[
            { label: 'Files and folders', onPick: onFiles },
            {
              label: 'Export everything…',
              onPick: () =>
                onExport({ request: { all: true }, heading: 'Export all of Knowledge' }),
            },
          ]}
        />
      </div>
      <div className="bold-knowledge-list">
        {query.trim() !== '' ? (
          <SearchResults
            search={search}
            debounced={debounced}
            onOpen={onOpen}
            onClear={() => onQueryChange('')}
          />
        ) : tag !== null ? (
          <TaggedNotes
            notes={tree.data?.notes ?? []}
            tag={tag}
            active={active}
            place={(at) => placeLabel(tree.data, agents, at)}
            onOpen={onOpen}
            onClear={() => onTag(null)}
          />
        ) : (
          <>
            {tree.isPending && <p role="status">Loading notes…</p>}
            {tree.isError && <p role="alert">Couldn’t load the notes.</p>}
            {tree.data && tree.data.notes.length + tree.data.documents.length === 0 && (
              <p className="bold-library-empty-list">No notes yet. Start one, or add a file.</p>
            )}
            {tree.data && (
              <KnowledgeTree
                tree={tree.data}
                agents={agents}
                folders={folders}
                folder={folder}
                active={active}
                drag={drag}
                menuOf={(row) => menuOf(row, tree.data)}
                onFolder={onFolder}
                onOpen={onOpen}
                onRename={(row) =>
                  !(row.kind === 'folder' && isKept(row.path)) &&
                  onDialog({ kind: row.kind === 'folder' ? 'folder-move' : 'move', path: row.path })
                }
              />
            )}
          </>
        )}
        <TagCloud notes={tree.data?.notes ?? []} tag={tag} onTag={onTag} />
      </div>
    </nav>
  )
}
