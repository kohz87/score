import { WorkspaceBinarySchema, WorkspaceConflictSchema } from '@score/contract'
import { ApiError } from './api.ts'

// What the file routes of a folder have in common for whoever asks them: an agent's Workspace page (contract section 8) and
// Code (section 30).

const rootParam = (root: string | undefined) =>
  root === undefined ? '' : `&root=${encodeURIComponent(root)}`
/** The address of a path under the routes of one folder; `root` is the folder the page is showing. */
export const pathIn = (base: string, tail: string, path: string, extra = '', root?: string) =>
  `${base}/${tail}?path=${encodeURIComponent(path)}${extra}${rootParam(root)}`

const IMAGE = /\.(png|jpe?g|gif|webp)$/i
export const isImagePath = (path: string) => IMAGE.test(path)
export const isPdfPath = (path: string) => /\.pdf$/i.test(path)

/** Why a save would be refused: the file is reached through a link, or its folder can't be written in. */
export type Fixed = 'link' | 'rights'
export type LoadedFile =
  | { kind: 'text'; content: string; etag: string; fixed: Fixed | null }
  | { kind: 'binary'; size: number; reason: 'binary' | 'too_large' }

/** Text comes back as text/plain with an ETag header; everything else previewable is shown by URL. */
export async function fetchFileAt(url: string, signal?: AbortSignal): Promise<LoadedFile> {
  const response = await fetch(url, {
    credentials: 'same-origin',
    ...(signal ? { signal } : {}),
  })
  const type = response.headers.get('content-type') ?? ''
  if (!response.ok) {
    const payload: unknown = await response.json().catch(() => null)
    const error = (payload as { error?: { code?: string; message?: string } } | null)?.error
    throw new ApiError(
      response.status,
      error?.code ?? 'request_failed',
      error?.message ?? 'Couldn’t complete that. Try again.',
    )
  }
  if (type.startsWith('application/json')) {
    const binary = WorkspaceBinarySchema.parse(await response.json())
    return { kind: 'binary', size: binary.size, reason: binary.reason }
  }
  const etag = (response.headers.get('etag') ?? '').replace(/^"|"$/g, '')
  const why = response.headers.get('x-score-read-only')
  const fixed = why === 'link' || why === 'rights' ? why : null
  return { kind: 'text', content: await response.text(), etag, fixed }
}

export function conflictOf(error: unknown): { etag: string | null } | null {
  if (!(error instanceof ApiError) || error.status !== 412) return null
  const parsed = WorkspaceConflictSchema.safeParse(error.details)
  return parsed.success ? parsed.data : null
}

/** One plain sentence for a failed workspace action. */
export function workspaceFailure(error: unknown, action: string): string {
  if (error instanceof ApiError) {
    if (error.code === 'not_paired')
      return `Pair this browser using the link in the server terminal to ${action}.`
    if (
      [
        'workspace_unavailable',
        'workspace_changed',
        'exists',
        'not_empty',
        'blocked',
        'bad_path',
        'symlink',
      ].includes(error.code)
    )
      return error.message
    if (error.code === 'payload_too_large') return 'That is too large for the workspace.'
    if (error.status === 404) return 'That is no longer there.'
    if (error.status === 403) return error.message
  }
  return `Couldn’t ${action}. Try again.`
}
