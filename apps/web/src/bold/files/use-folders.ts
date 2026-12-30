import type { ChatResultsJob, WorkspaceEntry } from '@score/contract'
import { useQueries, useQueryClient } from '@tanstack/react-query'
import { useEffect, useMemo } from 'react'
import { parentPath, type TreeItem } from '../../components/file-tree/tree-model.ts'
import { ApiError } from '../../data/api.ts'
import { loadFailure } from '../../data/load-failure.ts'
import { useStream } from '../../data/query-client.ts'
import { treeQuery, workspaceKey } from '../../routes/team/workspace-queries.ts'
import { factKey, type FileFact } from './chat-tree.ts'

/** The row of an entry of an agent's folder; '' is the folder itself. */
export const folderRowId = (agentId: string, path: string) => `folder:${agentId}/${path}`

/** The path such a row stands for. */
export const folderRowPath = (agentId: string, id: string) =>
  id.slice(folderRowId(agentId, '').length)

/** Folders read at once for sizes and for what is gone. */
const FACT_FOLDERS = 60

export type FolderRead = { entries?: WorkspaceEntry[] | undefined; error?: unknown }

/** An agent's folder as a tree, as far as it was opened: a folder is read when it opens. */
export function folderTree(
  agentId: string,
  folders: ReadonlyMap<string, FolderRead>,
  path = '',
): TreeItem[] | undefined {
  return folders.get(path)?.entries?.map((entry): TreeItem => {
    const own = path === '' ? entry.name : `${path}/${entry.name}`
    const { name, hidden, mtime: at, size } = entry
    const common = { id: folderRowId(agentId, own), name, at, ...(hidden ? { hidden } : {}) }
    if (entry.kind !== 'dir')
      return { ...common, size, kind: entry.kind === 'symlink' ? 'link' : 'file' }
    const read = folders.get(own)
    return {
      ...{ ...common, kind: 'folder', children: folderTree(agentId, folders, own) },
      ...(read?.error ? { problem: loadFailure(read.error, 'this folder').text } : {}),
    }
  })
}

/** The folders of an agent that are open, with all above them: the ones to read. */
export function openFolders(agentId: string, opened: ReadonlyMap<string, boolean>): string[] {
  const prefix = folderRowId(agentId, '')
  const open = new Set([''])
  for (const [id, is] of opened)
    if (is && id.startsWith(prefix)) open.add(folderRowPath(agentId, id))
  // One inside a closed folder isn't on screen.
  const inSight = (path: string): boolean =>
    path === '' || (open.has(path) && inSight(parentPath(path)))
  return [...open].filter(inSight)
}

export function useAgentFolder(
  agentId: string | null,
  opened: ReadonlyMap<string, boolean>,
  visible: boolean,
): {
  items: TreeItem[] | undefined
  /** Why the folder itself can't be read. */
  error: unknown
  retry: (path: string) => void
} {
  const paths = useMemo(
    () => (agentId === null ? [] : openFolders(agentId, opened)),
    [agentId, opened],
  )
  const reads = useQueries({
    queries: paths.map((path) => ({ ...treeQuery(agentId!, path), enabled: visible })),
  })
  const folders = new Map<string, FolderRead>(
    // A folder read before stays on screen when reading it again fails for a moment; one that is gone does not.
    paths.map((path, index) => {
      const { data, error } = reads[index]!
      return [path, error && (!data || isGone(error)) ? { error } : { entries: data }]
    }),
  )
  return {
    items: agentId === null ? undefined : folderTree(agentId, folders),
    error: folders.get('')?.error ?? null,
    retry: (path) => void reads[paths.indexOf(path)]?.refetch(),
  }
}

const isGone = (error: unknown) => error instanceof ApiError && error.status === 404

/** Sizes of the files agents made here, and which are gone, read from the folders they lie in. */
export function useFileFacts(
  jobs: readonly ChatResultsJob[],
  visible: boolean,
): ReadonlyMap<string, FileFact> {
  const folders = useMemo(() => {
    const found = new Map<string, { agentId: string; folder: string; where: string | undefined }>()
    for (const { files } of jobs)
      for (const { agentId, target } of files) {
        if (target.kind !== 'workspace') continue
        const folder = parentPath(target.path)
        found.set(factKey(agentId, folder, target.folder), {
          ...{ agentId, folder, where: target.folder },
        })
      }
    return [...found.values()].slice(0, FACT_FOLDERS)
  }, [jobs])
  const reads = useQueries({
    queries: folders.map(({ agentId, folder, where }) => ({
      ...treeQuery(agentId, folder, undefined, where),
      enabled: visible,
    })),
  })
  const read = new Map(
    folders.map(({ agentId, folder, where }, index) => [
      factKey(agentId, folder, where),
      reads[index]!,
    ]),
  )
  const facts = new Map<string, FileFact>()
  for (const { files } of jobs)
    for (const { agentId, target } of files) {
      if (target.kind !== 'workspace') continue
      const { data, error } =
        read.get(factKey(agentId, parentPath(target.path), target.folder)) ?? {}
      const name = target.path.slice(target.path.lastIndexOf('/') + 1)
      const entry = data?.find((one) => one.name === name)
      const key = factKey(agentId, target.path, target.folder)
      if (isGone(error)) facts.set(key, 'gone')
      else if (entry) facts.set(key, { size: entry.size })
      else if (data) facts.set(key, 'gone')
    }
  return facts
}

/** Agents write while Files is open: their folders are read again, at most every two seconds. */
export function useFreshFolders(agentIds: readonly string[], visible: boolean): void {
  const stream = useStream()
  const queryClient = useQueryClient()
  const key = [...new Set(agentIds)].sort().join('\n')
  useEffect(() => {
    if (!visible || key === '') return
    const agents = new Set(key.split('\n'))
    const timers = new Map<string, ReturnType<typeof setTimeout>>()
    const off = stream.subscribe((event) => {
      if (event.type !== 'watch.frame') return
      const { agentId } = event.data
      if (!agents.has(agentId) || timers.has(agentId)) return
      timers.set(
        agentId,
        setTimeout(() => {
          timers.delete(agentId)
          void queryClient.invalidateQueries({ queryKey: [...workspaceKey(agentId), 'tree'] })
        }, 2000),
      )
    })
    return () => {
      off()
      timers.forEach((timer) => clearTimeout(timer))
    }
  }, [key, queryClient, stream, visible])
}
