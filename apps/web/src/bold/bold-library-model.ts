import type { KnowledgeExportRequest, KnowledgeTree } from '@score/contract'

export type Dialog =
  | { kind: 'new'; initial: string }
  | { kind: 'move'; path: string }
  | { kind: 'delete'; path: string }
  | { kind: 'folder'; parent: string; fromNav?: boolean }
  | { kind: 'folder-move'; path: string }
  | { kind: 'folder-delete'; path: string }
  | null

export type ExportRequest = { request: KnowledgeExportRequest; heading: string }

/** The page shows the list or one note where the shell itself switches to its phone layout. */
export const PHONE = '(max-width: 860px)'

/** The chips' value for "uploaded files"; real folder paths never start with a slash. */
export const DOCUMENTS = '/documents'

/** The page's own width decides its columns: beside the note there must be room for the list (280px), and in `wide` for
 *  the right column (288px) with two readable halves of a split note left between them. */
export const widthOf = (width: number): 'narrow' | 'mid' | 'wide' =>
  width >= 1180 ? 'wide' : width >= 860 ? 'mid' : 'narrow'

export const isInside = (path: string, folder: string) => path.startsWith(`${folder}/`)

/** `a/b/c` is inside `a/b/c`, `a/b` and `a`. */
export function folderChain(folder: string): string[] {
  const parts = folder.split('/').filter(Boolean)
  return parts.map((_, index) => parts.slice(0, index + 1).join('/'))
}

/** The chip in force: a folder that was deleted or moved away is no longer a choice, so everything shows again. */
export const folderInForce = (folder: string, tree: KnowledgeTree | undefined): string =>
  !tree || folder === DOCUMENTS || tree.folders.includes(folder) ? folder : ''

/** Whether the list shows `path` under the chosen chip. */
export const isShown = (path: string, folder: string, documents: boolean): boolean =>
  folder === '' || (folder === DOCUMENTS ? documents : isInside(path, folder))

/** The rows of chips: the top folders, then one row for each step into the chosen folder that has folders of its own. */
export function chipRows(folders: readonly string[], chosen: string): string[][] {
  const sorted = [...folders].sort((a, b) => a.localeCompare(b))
  const inFolder = (parent: string) =>
    sorted.filter((folder) =>
      parent === ''
        ? !folder.includes('/')
        : isInside(folder, parent) && !folder.slice(parent.length + 1).includes('/'),
    )
  const rows = [inFolder('')]
  for (const step of chosen === DOCUMENTS ? [] : folderChain(chosen)) {
    const row = inFolder(step)
    if (row.length > 0) rows.push(row)
  }
  return rows
}

export type ListEntry = {
  path: string
  title: string
  document: boolean
  /** Shown beside the title only when another row has the same one. */
  folder: string | null
}

/** Notes and files under the chosen chip, newest first. */
export function listEntries(tree: KnowledgeTree, folder: string): ListEntry[] {
  const nameOf = (path: string) => path.split('/').pop() ?? path
  const all = [
    ...tree.notes.map((note) => ({
      path: note.path,
      title: note.title || nameOf(note.path).replace(/\.md$/i, ''),
      document: false,
      mtime: note.mtime,
    })),
    ...tree.documents.map((file) => ({
      path: file.path,
      title: nameOf(file.path),
      document: true,
      mtime: file.mtime,
    })),
  ]
    .filter((entry) => isShown(entry.path, folder, entry.document))
    .sort((a, b) => Date.parse(b.mtime) - Date.parse(a.mtime))
  const seen = new Map<string, number>()
  for (const { title } of all) seen.set(title, (seen.get(title) ?? 0) + 1)
  return all.map(({ path, title, document }) => ({
    path,
    title,
    document,
    folder: seen.get(title)! > 1 ? path.split('/').slice(0, -1).join('/') || 'top level' : null,
  }))
}

export const filesInDrag = (event: { dataTransfer: DataTransfer }) =>
  event.dataTransfer.types.includes('Files')
