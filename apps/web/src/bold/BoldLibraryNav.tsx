import { useRef } from 'react'
import { ACCEPT_FILES } from '../routes/knowledge/knowledge-files.ts'
import { KnowledgeMenu } from '../routes/knowledge/KnowledgeMenu.tsx'
import { baseName } from '../routes/knowledge/knowledge-paths.ts'
import type { useKnowledgeTree, useSearch } from '../routes/knowledge/knowledge-queries.ts'
import { PlusIcon, SearchIcon, UploadIcon } from './BoldIcons.tsx'
import { SearchResults } from './BoldLibrarySearchResults.tsx'
import { DOCUMENTS, type Dialog } from './bold-library-model.ts'
import { FolderChips, PageList } from './KnowledgePageParts.tsx'

/** The page's one list column: search, folders, New note and Add file, then the notes. */
export function BoldLibraryNav({
  active,
  debounced,
  dropTarget,
  flowBusy,
  folder,
  onDialog,
  onDragging,
  onDropTarget,
  onExportAll,
  onFiles,
  onFolder,
  onOpen,
  onQueryChange,
  onUpload,
  query,
  reading,
  search,
  tree,
  uploadFolder,
}: {
  /** The open note or file; null while the Files view is on. */
  active: string | null
  debounced: string
  dropTarget: string | null
  flowBusy: boolean
  /** The chosen chip: '' for everything, DOCUMENTS for the uploaded files, else a folder. */
  folder: string
  onDialog: (dialog: Dialog) => void
  onDragging: (dragging: boolean) => void
  onDropTarget: (folder: string | null) => void
  onExportAll: () => void
  onFiles: () => void
  onFolder: (folder: string) => void
  onOpen: (path: string) => void
  onQueryChange: (query: string) => void
  onUpload: (files: File[], folder: string) => void
  query: string
  reading: boolean
  search: ReturnType<typeof useSearch>
  tree: ReturnType<typeof useKnowledgeTree>
  uploadFolder: string
}) {
  const uploadInput = useRef<HTMLInputElement>(null)
  const parent = folder === DOCUMENTS ? '' : folder
  return (
    <nav className="bold-library-nav" aria-label="Library notes" hidden={reading}>
      <h1 className="bold-knowledge-h1">Knowledge</h1>
      <label className="bold-library-search">
        <SearchIcon size={14} />
        <span className="kn-sr">Search the Library</span>
        <input
          type="search"
          placeholder="Search knowledge"
          value={query}
          onChange={(event) => onQueryChange(event.target.value)}
        />
      </label>
      <FolderChips
        tree={tree.data}
        folder={folder}
        dropTarget={dropTarget}
        onFolder={onFolder}
        onDropTarget={onDropTarget}
        onDragging={onDragging}
        onUpload={onUpload}
        onRename={(path) => onDialog({ kind: 'folder-move', path })}
        onDelete={(path) => onDialog({ kind: 'folder-delete', path })}
      />
      <div className="bold-library-tools">
        <button
          type="button"
          onClick={() => onDialog({ kind: 'new', initial: parent ? `${parent}/` : '' })}
        >
          <PlusIcon size={14} /> New note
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
            onUpload(files, uploadFolder)
          }}
        />
        <button type="button" disabled={flowBusy} onClick={() => uploadInput.current?.click()}>
          <UploadIcon size={14} /> {flowBusy ? 'Uploading…' : 'Add file'}
        </button>
        <KnowledgeMenu
          label="More for Knowledge"
          name="Knowledge actions"
          head="Knowledge"
          items={[
            {
              label: parent ? `New folder in ${baseName(parent)}…` : 'New folder…',
              onPick: () => onDialog({ kind: 'folder', parent, fromNav: true }),
            },
            { label: 'Files and folders', onPick: onFiles },
            { label: 'Export everything…', onPick: onExportAll },
          ]}
        />
      </div>
      {query.trim() !== '' ? (
        <SearchResults search={search} debounced={debounced} onOpen={onOpen} />
      ) : (
        <PageList tree={tree} folder={folder} active={active} onOpen={onOpen} />
      )}
    </nav>
  )
}
