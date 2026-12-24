import type { KnowledgeNoteSummary, KnowledgeTree } from '@score/contract'
import { baseName, folderOf } from '../routes/knowledge/knowledge-paths.ts'
import { isMemory, isMemoryRoot, MEMORY } from '../routes/knowledge/memory/memory-places.ts'

// The tree of the Knowledge page as flat rows, the way a screen reader and the arrow keys walk through it.

interface Place {
  path: string
  /** What the row says. */
  name: string
  /** 1 at the top, as `aria-level` counts. */
  level: number
  position: number
  siblings: number
}
export type FolderRow = Place & { kind: 'folder'; open: boolean; count: number }
export type FileRow = Place & { kind: 'note' | 'document' }
export type TreeRow = FolderRow | FileRow

const byName = (a: string, b: string) =>
  a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }) || (a < b ? -1 : 1)

/** What agents remember stands last (contract §12, Memory). */
const compareFolders = (a: string, b: string) =>
  Number(isMemoryRoot(a)) - Number(isMemoryRoot(b)) || byName(a, b)

/** `a/b/c` lies in `a/b` and `a`. */
export function foldersAbove(path: string): string[] {
  const parts = path.split('/').slice(0, -1)
  return parts.map((_, index) => parts.slice(0, index + 1).join('/'))
}

const isWithin = (path: string, folder: string) => path === folder || path.startsWith(`${folder}/`)

/** Where a path is after `from` became `to`; `from` may be a folder above it. */
export const movedPath = (path: string, from: string, to: string) =>
  isWithin(path, from) ? `${to}${path.slice(from.length)}` : path

function grouped<T>(items: readonly T[], keyOf: (item: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>()
  for (const item of items) {
    const group = groups.get(keyOf(item))
    if (group) group.push(item)
    else groups.set(keyOf(item), [item])
  }
  return groups
}

const NO_NAMES: ReadonlyMap<string, string> = new Map()

/** The rows in sight: what is in a closed folder isn't among them. `names`: folders that are called something else. */
export function treeRows(
  tree: KnowledgeTree,
  open: ReadonlySet<string>,
  names: ReadonlyMap<string, string> = NO_NAMES,
): TreeRow[] {
  const files = [
    ...tree.notes.map((note) => ({ kind: 'note' as const, path: note.path, name: note.title })),
    ...tree.documents.map((file) => ({
      kind: 'document' as const,
      path: file.path,
      name: file.path.slice(file.path.lastIndexOf('/') + 1),
    })),
  ]
  const counts = new Map<string, number>()
  // An agent's folder is there before it has a note.
  const folders = new Set([
    ...tree.folders,
    ...tree.memory.flatMap(({ path, left }) => (left ? [] : [path])),
  ])
  for (const { path } of tree.memory) if (folders.has(path)) folders.add(MEMORY)
  for (const { path } of files)
    for (const folder of foldersAbove(path)) {
      counts.set(folder, (counts.get(folder) ?? 0) + 1)
      folders.add(folder)
    }
  const foldersIn = grouped([...folders].sort(compareFolders), folderOf)
  const filesIn = grouped(files, (file) => folderOf(file.path))
  const rows: TreeRow[] = []
  const add = (folder: string, level: number): void => {
    const inside = foldersIn.get(folder) ?? []
    const own = filesIn.get(folder) ?? []
    // Two notes with one title in one folder go by their file names.
    const titles = grouped(own, (file) => file.name)
    const named = own
      .map((file) => ({
        ...file,
        name: !file.name || titles.get(file.name)!.length > 1 ? baseName(file.path) : file.name,
      }))
      .sort((a, b) => byName(a.name, b.name) || byName(a.path, b.path))
    const siblings = inside.length + named.length
    for (const [index, path] of inside.entries()) {
      const isOpen = open.has(path)
      rows.push({
        kind: 'folder',
        path,
        name: names.get(path) ?? path.slice(path.lastIndexOf('/') + 1),
        level,
        position: index + 1,
        siblings,
        open: isOpen,
        count: counts.get(path) ?? 0,
      })
      if (isOpen) add(path, level + 1)
    }
    for (const [index, file] of named.entries())
      rows.push({ ...file, level, position: inside.length + index + 1, siblings })
  }
  add('', 1)
  return rows
}

/** Every tag with the number of its notes, the most used first. */
export function tagCounts(
  notes: readonly KnowledgeNoteSummary[],
): { tag: string; count: number }[] {
  const counts = new Map<string, number>()
  for (const note of notes) for (const tag of note.tags) counts.set(tag, (counts.get(tag) ?? 0) + 1)
  return [...counts]
    .map(([tag, count]) => ({ tag, count }))
    .sort((a, b) => b.count - a.count || byName(a.tag, b.tag))
}

export const withTag = (notes: readonly KnowledgeNoteSummary[], tag: string) =>
  notes
    .filter((note) => note.tags.includes(tag))
    .sort((a, b) => byName(a.title, b.title) || byName(a.path, b.path))

/** Whether something can be dropped there: not where it is already, and no folder into itself. */
export const canMoveTo = (path: string, folder: string): boolean =>
  folderOf(path) !== folder && !isWithin(folder, path)

export const placeIn = (folder: string, path: string): string => {
  const name = path.slice(path.lastIndexOf('/') + 1)
  return folder === '' ? name : `${folder}/${name}`
}

/** The note that is open when nobody chose one: the newest, one of an agent's memory only when there is no other. */
export function newestNote(tree: KnowledgeTree): string | null {
  let newest: KnowledgeNoteSummary | null = null
  const shared = tree.notes.filter((note) => !isMemory(tree, note.path))
  for (const note of shared.length > 0 ? shared : tree.notes)
    if (!newest || Date.parse(note.mtime) > Date.parse(newest.mtime)) newest = note
  return newest?.path ?? null
}

const OPEN_KEY = 'score.knowledge.open'

/** The folders this browser has open. */
export function readOpen(): ReadonlySet<string> {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(OPEN_KEY) ?? '[]')
    return new Set(Array.isArray(stored) ? stored.filter((item) => typeof item === 'string') : [])
  } catch {
    return new Set()
  }
}

export function writeOpen(open: ReadonlySet<string>): void {
  try {
    localStorage.setItem(OPEN_KEY, JSON.stringify([...open].slice(-500)))
  } catch {
    // A browser that keeps nothing still shows the tree.
  }
}
