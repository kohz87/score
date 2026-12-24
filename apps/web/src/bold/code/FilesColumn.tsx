import type { CodeSearchHit, GitState } from '@score/contract'
import type { ReactNode } from 'react'
import { LoadProblem } from '../../components/LoadProblem.tsx'
import type { SearchWords } from './code-api.ts'
import { CodeTree, type Entry } from './CodeTree.tsx'
import { FILE_KEY, SEARCH_KEY } from './editor/KeyList.tsx'
import { SearchFiles } from './editor/SearchFiles.tsx'
import type { EntryAct } from './EntryMenu.tsx'
import type { FolderKey } from './tabs-model.ts'
import { lettersOf, type CodeTreeState } from './use-code-tree.ts'

export type FilesView = 'files' | 'search'
export interface Searching {
  view: FilesView
  words: SearchWords
  /** Goes up when somebody asks for the field. */
  asked: number
}
export const NO_SEARCH: Searching = {
  ...{ view: 'files', words: { text: '', matchCase: false, wholeWord: false }, asked: 0 },
}
const TOP: Entry = { path: '', kind: 'folder' }

/** The left of Code: the folder's name, then its files, or the search in all of them. */
export function FilesColumn({
  folder,
  on,
  head,
  tree,
  current,
  git,
  writable,
  searching,
  onSearching,
  onGoToFile,
  onOpen,
  onHit,
  onAct,
}: {
  folder: FolderKey
  /** The folder is open: without it there is nothing to show. */
  on: boolean
  head: ReactNode
  tree: CodeTreeState
  current: string | null
  git: GitState | undefined
  writable: boolean
  searching: Searching
  onSearching: (next: Searching) => void
  onGoToFile: () => void
  onOpen: (path: string, typing: boolean) => void
  onHit: (path: string, hit: CodeSearchHit) => void
  onAct: (act: EntryAct, entry: Entry) => void
}) {
  if (!on)
    return (
      <>
        {head}
        <p className="code-note">No files to show.</p>
      </>
    )
  const { view, words, asked } = searching
  return (
    <>
      {head}
      <div className="code-views">
        <div className="seg code-seg" role="group" aria-label="Files or search">
          <button
            type="button"
            className={view === 'files' ? 'on' : undefined}
            aria-pressed={view === 'files'}
            onClick={() => onSearching({ ...searching, view: 'files' })}
          >
            Files
          </button>
          <button
            type="button"
            className={view === 'search' ? 'on' : undefined}
            aria-pressed={view === 'search'}
            title={`Search in all files (${SEARCH_KEY()})`}
            onClick={() => onSearching({ ...searching, view: 'search' })}
          >
            Search
          </button>
        </div>
        <button
          type="button"
          className="code-round"
          aria-label="Go to a file"
          title={`Go to a file (${FILE_KEY()})`}
          onClick={onGoToFile}
        >
          <GoToIcon />
        </button>
      </div>
      {view === 'search' ? (
        <SearchFiles
          {...{ folder, words, asked, onOpen: onHit }}
          onWords={(next) => onSearching({ ...searching, words: next })}
        />
      ) : (
        <>
          {tree.top.isPending && (
            <p className="code-note" role="status">
              Loading…
            </p>
          )}
          {tree.top.isError && (
            <LoadProblem
              className="code-note"
              error={tree.top.error}
              what="the files of this folder"
              onRetry={() => void tree.top.refetch()}
            />
          )}
          {tree.top.data && tree.rows.length === 0 && (
            <p className="code-note">This folder is empty.</p>
          )}
          <CodeTree
            tree={tree}
            current={current}
            letters={lettersOf(git)}
            writable={writable}
            onOpen={onOpen}
            onAct={onAct}
          />
          {writable && tree.top.data && (
            <div className="code-tree-new">
              <button type="button" className="code-pill" onClick={() => onAct('new-file', TOP)}>
                New file…
              </button>
              <button type="button" className="code-pill" onClick={() => onAct('new-folder', TOP)}>
                New folder…
              </button>
            </div>
          )}
        </>
      )}
    </>
  )
}

/** A sheet with an arrow into it. */
function GoToIcon() {
  return (
    <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" fill="none">
      <g stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
        <path d="M5 5.5V3.2c0-.7.5-1.2 1.2-1.2h3.6L13 5.2v7.6c0 .7-.5 1.2-1.2 1.2H6.2c-.7 0-1.2-.5-1.2-1.2v-1.3" />
        <path d="M2 8.5h6.5M6.5 6.5l2 2-2 2" />
      </g>
    </svg>
  )
}
