import {
  CodeCommandListSchema,
  CodeCommandRestSchema,
  CodeCommandSchema,
  CodeCommentListSchema,
  CodeCommentSchema,
  CodeFileNamesSchema,
  CodeFolderAgentsSchema,
  CodeFolderListSchema,
  CodePresenceSchema,
  CodeSearchSchema,
  GitStateSchema,
  WorkspaceTreeSchema,
  WorkspaceWriteResponseSchema,
  type CodeCommentRequest,
} from '@score/contract'
import { ApiError, apiFetch } from '../../data/api.ts'
import { fetchFileAt, isImagePath, isPdfPath, pathIn } from '../../data/folder-files.ts'
import { withEnds, withoutEnds } from './line-ends.ts'
import { partsOfKey, type FolderKey, type Latest } from './tabs-model.ts'
import type { TabsApi } from './tabs-session.ts'

// What Code asks the server (contract section 30). Requests for files and Git name the folder's real path, so that nothing is
// done in another folder when the ref leads elsewhere by then.

const baseOf = (ref: string) => `code/folders/${encodeURIComponent(ref)}`
const at = (key: FolderKey, tail: string) => {
  const { ref, root } = partsOfKey(key)
  return `${baseOf(ref)}/${tail}?root=${encodeURIComponent(root)}`
}
const withPath = (key: FolderKey, tail: string, path: string, extra = '') => {
  const { ref, root } = partsOfKey(key)
  return pathIn(baseOf(ref), tail, path, extra, root)
}
const post = (path: string, body: unknown, idempotency: string, method = 'POST') =>
  apiFetch(path, {
    ...{ method, body: JSON.stringify(body) },
    headers: { 'Idempotency-Key': idempotency },
  })

export const fileAddress = (key: FolderKey, path: string, download = false) =>
  `/api/${withPath(key, 'file', path, download ? '&download=1' : '')}`

export const readFolders = async (signal?: AbortSignal) =>
  CodeFolderListSchema.parse(await apiFetch('code/folders', signal ? { signal } : {})).folders

/** Pictures and PDFs come as bytes that no text is made of here: only whether they are there, and which version. */
async function seen(key: FolderKey, path: string): Promise<Latest> {
  const { ok, status, headers } = await fetch(fileAddress(key, path), {
    ...{ method: 'HEAD', credentials: 'same-origin' },
  })
  if (!ok) throw new ApiError(status, 'request_failed', 'Couldn’t read that. Try again.')
  const size = Number(headers.get('content-length') ?? 0)
  return { kind: 'other', reason: 'binary', size, version: headers.get('etag') ?? '' }
}

export const tabsApi: TabsApi = {
  async read(key, path): Promise<Latest> {
    try {
      if (isImagePath(path) || isPdfPath(path)) return await seen(key, path)
      const file = await fetchFileAt(fileAddress(key, path))
      if (file.kind === 'binary') return { kind: 'other', reason: file.reason, size: file.size }
      const { etag, fixed } = file
      return { kind: 'text', etag, fixed, ...withoutEnds(file.content) }
    } catch (error) {
      if (error instanceof ApiError && error.status === 404) return { kind: 'gone' }
      throw error
    }
  },
  write: async (key, path, { text, eol, etag }) =>
    WorkspaceWriteResponseSchema.parse(
      await apiFetch(withPath(key, 'file', path), {
        method: 'PUT',
        body: JSON.stringify({ content: withEnds({ text, eol }), etag }),
      }),
    ).etag,
}

export const readTree = async (key: FolderKey, path: string, signal: AbortSignal) =>
  WorkspaceTreeSchema.parse(await apiFetch(withPath(key, 'tree', path), { signal })).entries
/** The paths of all files, for "Go to a file". */
export const readNames = async (key: FolderKey, signal: AbortSignal) =>
  CodeFileNamesSchema.parse(await apiFetch(at(key, 'files'), { signal }))
export interface SearchWords {
  text: string
  matchCase: boolean
  wholeWord: boolean
}
export const searchFiles = async (
  key: FolderKey,
  { text, matchCase, wholeWord }: SearchWords,
  signal: AbortSignal,
) => {
  const how = `${matchCase ? '&case=1' : ''}${wholeWord ? '&word=1' : ''}`
  const address = `${at(key, 'search')}&text=${encodeURIComponent(text)}${how}`
  return CodeSearchSchema.parse(await apiFetch(address, { signal }))
}
export const makeEntry = (key: FolderKey, path: string, kind: 'file' | 'dir', id: string) =>
  post(at(key, 'entries'), { path, kind }, id)
export const moveEntry = (key: FolderKey, from: string, to: string, id: string) =>
  post(at(key, 'move'), { from, to }, id)
export const removeEntry = (key: FolderKey, path: string, recursive: boolean) =>
  apiFetch(withPath(key, 'entries', path, recursive ? '&recursive=1' : ''), { method: 'DELETE' })

export const readGit = async (key: FolderKey, signal?: AbortSignal) =>
  GitStateSchema.parse(await apiFetch(at(key, 'git'), signal ? { signal } : {}))

export const readPresence = async (ref: string, signal: AbortSignal) =>
  CodePresenceSchema.parse(await apiFetch(`${baseOf(ref)}/presence`, { signal })).agents
export const readFolderAgents = async (ref: string, signal: AbortSignal) =>
  CodeFolderAgentsSchema.parse(await apiFetch(`${baseOf(ref)}/agents`, { signal })).agents
export const readComments = async (ref: string, path: string, signal: AbortSignal) =>
  CodeCommentListSchema.parse(
    await apiFetch(`${baseOf(ref)}/comments?path=${encodeURIComponent(path)}`, { signal }),
  ).comments
export const addComment = async (ref: string, comment: CodeCommentRequest, id: string) =>
  CodeCommentSchema.parse(await post(`${baseOf(ref)}/comments`, comment, id))
export const patchComment = async (
  ref: string,
  commentId: string,
  patch: { resolved: boolean } | { sendTo: string },
  id: string,
) => CodeCommentSchema.parse(await post(`${baseOf(ref)}/comments/${commentId}`, patch, id, 'PATCH'))

export const readCommands = async (ref: string, signal?: AbortSignal) =>
  CodeCommandListSchema.parse(await apiFetch(`${baseOf(ref)}/commands`, signal ? { signal } : {}))
    .commands
export const readRest = async (ref: string, id: string, after: number) =>
  CodeCommandRestSchema.parse(await apiFetch(`${baseOf(ref)}/commands/${id}?after=${after}`))
export const runCommand = async (ref: string, line: string, id: string) =>
  CodeCommandSchema.parse(await post(`${baseOf(ref)}/commands`, { line }, id))
export const stopCommand = async (ref: string, id: string) =>
  CodeCommandSchema.parse(
    await apiFetch(`${baseOf(ref)}/commands/${id}/stop`, { method: 'POST', body: '{}' }),
  )
