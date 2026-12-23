import type { GitState, WorkspaceEntry } from '@score/contract'
import { useQueries, useQueryClient } from '@tanstack/react-query'
import { useMemo, useState } from 'react'
import { workspaceFailure } from '../../data/folder-files.ts'
import { treeRows, type TreeItem } from '../../components/file-tree/tree-model.ts'
import { readTree } from './code-api.ts'
import { inFolder } from './code-queries.ts'
import { joined, parentOf, written } from './code-words.ts'
import { partsOfKey, type FolderKey } from './tabs-model.ts'

const KIND = { dir: 'folder', file: 'file', symlink: 'link' } as const

/** The letter beside a file, as Git writes it, and what it means. */
export const LETTERS = {
  ...{ added: ['A', 'new'], changed: ['M', 'changed'], type: ['M', 'changed'] },
  ...{ renamed: ['R', 'renamed'], copied: ['A', 'new'], conflict: ['!', 'in conflict'] },
  removed: ['D', 'deleted'],
} as const
export function lettersOf(git: GitState | undefined): ReadonlyMap<string, readonly string[]> {
  return new Map(git?.changes.map(({ path, kind }) => [path, LETTERS[kind]]))
}

export const foldersAbove = (path: string): string[] => {
  const above: string[] = []
  for (let one = parentOf(path); one !== ''; one = parentOf(one)) above.unshift(one)
  return above
}

/** The tree of one folder: a folder in it is read when it is opened, and again when something changed. */
export function useCodeTree(key: FolderKey, on: boolean, first: readonly string[]) {
  const { ref, root } = partsOfKey(key)
  const client = useQueryClient()
  const [opened, setOpened] = useState<ReadonlyMap<string, boolean>>(
    () => new Map(first.flatMap(foldersAbove).map((path) => [path, true])),
  )
  const [whole, setWhole] = useState<ReadonlySet<string>>(new Set())
  const wanted = ['', ...[...opened].flatMap(([path, open]) => (open ? [path] : []))]
  const reads = useQueries({
    queries: wanted.map((path) => ({
      queryKey: inFolder(ref, 'tree', root, path),
      queryFn: ({ signal }: { signal: AbortSignal }) => readTree(key, path, signal),
      ...{ enabled: on, retry: false, refetchOnWindowFocus: true },
    })),
    combine: (all) => ({
      top: all[0]!,
      byPath: new Map(wanted.map((path, at) => [path, all[at]!])),
    }),
  })
  const rows = useMemo(() => {
    const items = (path: string, entries: readonly WorkspaceEntry[]): TreeItem[] =>
      entries
        // Listed, but nothing in it can be opened here.
        .filter(({ name }) => name.toLowerCase() !== '.git')
        .map(({ name, kind, hidden }) => {
          const id = joined(path, name)
          const item: TreeItem = { id, name: written(name), kind: KIND[kind], hidden }
          if (kind !== 'dir') return item
          const read = reads.byPath.get(id)
          return {
            ...item,
            children: read?.data && items(id, read.data),
            // What was read stays when it can't be read again.
            problem:
              read?.isError && !read.data
                ? workspaceFailure(read.error, 'list this folder')
                : undefined,
          }
        })
    return treeRows(items('', reads.top.data ?? []), {
      ...{ opened, whole, sort: 'name', filter: '' },
    })
  }, [reads, opened, whole])
  return {
    rows,
    top: reads.top,
    toggle: (path: string, open: boolean) =>
      setOpened((now) => new Map([...now].filter(([one]) => one !== path)).set(path, open)),
    reveal: (path: string) =>
      setOpened(
        (now) => new Map([...now, ...foldersAbove(path).map((one) => [one, true] as const)]),
      ),
    /** A folder with another name stays as it was: open or closed. */
    renamed: (from: string, to: string) =>
      setOpened(
        (now) =>
          new Map(
            [...now].map(([path, open]) => [
              path === from || path.startsWith(`${from}/`) ? to + path.slice(from.length) : path,
              open,
            ]),
          ),
      ),
    forget: (path: string) =>
      setOpened(
        (now) => new Map([...now].filter(([one]) => one !== path && !one.startsWith(`${path}/`))),
      ),
    refresh: () => void client.invalidateQueries({ queryKey: inFolder(ref, 'tree') }),
    showAll: (path: string) => setWhole((now) => new Set(now).add(path)),
    retry: (path: string) => void reads.byPath.get(path)?.refetch(),
  }
}
export type CodeTreeState = ReturnType<typeof useCodeTree>
