import {
  WorkspaceGitSchema,
  WorkspaceInfoSchema,
  WorkspaceTreeSchema,
  WorkspaceWriteResponseSchema,
} from '@score/contract'
import { queryOptions, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { createContext, useContext } from 'react'
import { ApiError, apiFetch, apiUpload, type UploadProgress } from '../../data/api.ts'
import { fetchFileAt, pathIn, type LoadedFile } from '../../data/folder-files.ts'

const base = (agentId: string) => `agents/${encodeURIComponent(agentId)}/workspace`
const withPath = (agentId: string, tail: string, path: string, extra = '', root?: string) =>
  pathIn(base(agentId), tail, path, extra, root)

/** The root the browser is showing: every file request names it, so a root changed elsewhere is refused (409) rather
 * than acting on another folder. */
export const WorkspaceRootContext = createContext<string | undefined>(undefined)

export const workspaceKey = (agentId: string) => ['team', 'workspace', agentId] as const
/** `folder`: another one than its own, where the agent worked (`WorkFolderSchema`). It is only looked at. */
const inFolder = (folder?: string) =>
  folder === undefined ? '' : `&folder=${encodeURIComponent(folder)}`
export const treeKey = (agentId: string, path: string, root?: string, folder?: string) =>
  [...workspaceKey(agentId), 'tree', folder ?? root ?? '', path] as const
export const fileKey = (agentId: string, path: string, root?: string) =>
  [...workspaceKey(agentId), 'file', root ?? '', path] as const

export const fileUrl = (
  agentId: string,
  path: string,
  download = false,
  root?: string,
  folder?: string,
) =>
  `/api/${withPath(agentId, 'file', path, `${inFolder(folder)}${download ? '&download=1' : ''}`, root)}`

/** A picture by its name as an agent wrote it; the server says whether it may be shown (decision 273). */
export const pictureUrl = (agentId: string, name: string, folder?: string) =>
  `/api/${withPath(agentId, 'picture', name, inFolder(folder))}`

export function useWorkspace(agentId: string) {
  return useQuery({
    queryKey: workspaceKey(agentId),
    queryFn: async ({ signal }) =>
      WorkspaceInfoSchema.parse(await apiFetch(base(agentId), { signal })),
    // The folder is configured in Hermes and can change outside Score.
    refetchOnWindowFocus: true,
    refetchInterval: 20_000,
    retry: false,
  })
}

/** Branch and changed-file count of the repository around the root; null when there is none. */
export function useGitStatus(agentId: string) {
  const root = useContext(WorkspaceRootContext)
  return useQuery({
    queryKey: [...workspaceKey(agentId), 'git', root ?? ''] as const,
    queryFn: async ({ signal }) =>
      WorkspaceGitSchema.nullable().parse(
        await apiFetch(
          `${base(agentId)}/git${root === undefined ? '' : `?root=${encodeURIComponent(root)}`}`,
          {
            signal,
          },
        ),
      ),
    // The agent edits and commits while Score is open.
    refetchOnWindowFocus: true,
    refetchInterval: 20_000,
    retry: false,
  })
}

/** One folder of an agent's workspace. */
export const treeQuery = (agentId: string, path: string, root?: string, folder?: string) =>
  queryOptions({
    queryKey: treeKey(agentId, path, root, folder),
    queryFn: async ({ signal }) =>
      WorkspaceTreeSchema.parse(
        await apiFetch(withPath(agentId, 'tree', path, inFolder(folder), root), { signal }),
      ).entries,
    // The agent changes files while Score is open: look again when the window regains focus.
    refetchOnWindowFocus: true,
    staleTime: 0,
    retry: false,
  })

export function useTree(agentId: string, path: string, enabled = true) {
  const root = useContext(WorkspaceRootContext)
  return useQuery({ ...treeQuery(agentId, path, root), enabled })
}

export const fetchFile = (
  agentId: string,
  path: string,
  signal?: AbortSignal,
  root?: string,
  folder?: string,
): Promise<LoadedFile> => fetchFileAt(fileUrl(agentId, path, false, root, folder), signal)

export function useFile(agentId: string, path: string, enabled: boolean) {
  const root = useContext(WorkspaceRootContext)
  return useQuery({
    queryKey: fileKey(agentId, path, root),
    enabled,
    queryFn: ({ signal }) => fetchFile(agentId, path, signal, root),
    refetchOnWindowFocus: true,
    staleTime: 0,
    gcTime: 0,
    retry: false,
  })
}

export function useWorkspaceActions(agentId: string) {
  const queryClient = useQueryClient()
  const root = useContext(WorkspaceRootContext)
  const refreshTree = () =>
    queryClient.invalidateQueries({ queryKey: [...workspaceKey(agentId), 'tree'] })
  // The folder was changed elsewhere: look at the workspace again so the view follows it.
  const refreshInfo = (error: unknown) => {
    if (error instanceof ApiError && error.code === 'workspace_changed')
      void queryClient.invalidateQueries({ queryKey: workspaceKey(agentId) })
  }
  const json = (method: string, tail: string, body: unknown, withRoot = true) =>
    apiFetch(
      `${base(agentId)}/${tail}${withRoot && root !== undefined ? `?root=${encodeURIComponent(root)}` : ''}`,
      { method, body: JSON.stringify(body) },
    )
  return {
    setRoot: useMutation({
      mutationFn: async (path: string) =>
        WorkspaceInfoSchema.parse(await json('PUT', 'root', { path }, false)),
      onSuccess: async () => {
        queryClient.removeQueries({ queryKey: [...workspaceKey(agentId), 'tree'] })
        await queryClient.invalidateQueries({ queryKey: workspaceKey(agentId) })
      },
    }),
    save: useMutation({
      mutationFn: async (req: { path: string; content: string; etag: string | null }) =>
        WorkspaceWriteResponseSchema.parse(
          await apiFetch(withPath(agentId, 'file', req.path, '', root), {
            method: 'PUT',
            body: JSON.stringify({ content: req.content, etag: req.etag }),
          }),
        ).etag,
      onSuccess: refreshTree,
      onError: refreshInfo,
    }),
    create: useMutation({
      mutationFn: (req: { path: string; kind: 'file' | 'dir' }) => json('POST', 'entries', req),
      onSuccess: refreshTree,
      onError: refreshInfo,
    }),
    move: useMutation({
      mutationFn: (req: { from: string; to: string }) => json('POST', 'move', req),
      onSuccess: refreshTree,
      onError: refreshInfo,
    }),
    remove: useMutation({
      mutationFn: (req: { path: string; recursive: boolean }) =>
        apiFetch(
          withPath(agentId, 'entries', req.path, req.recursive ? '&recursive=1' : '', root),
          {
            method: 'DELETE',
          },
        ),
      onSuccess: refreshTree,
      onError: refreshInfo,
    }),
    upload: useMutation({
      mutationFn: (req: {
        path: string
        file: File
        onProgress?: (progress: UploadProgress) => void
      }) =>
        apiUpload(
          withPath(agentId, 'upload', req.path, '', root),
          req.file,
          req.onProgress,
          {},
          'POST',
        ),
      onSuccess: refreshTree,
      onError: refreshInfo,
    }),
  }
}
