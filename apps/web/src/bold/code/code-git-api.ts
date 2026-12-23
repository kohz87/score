import {
  CodeAuthorAnswerSchema,
  CodeAskSchema,
  CodeCommentListSchema,
  CodeReviewListSchema,
  CodeReviewSchema,
  GitCommittedSchema,
  GitDiffSchema,
  GitDiscardedListSchema,
  GitDiscardedSchema,
  GitStateSchema,
  type CodeAuthor,
  type CodeReviewRequest,
  type GitCommitRequest,
  type GitFilesRequest,
  type GitRemoteRequest,
  type GitSwitchRequest,
} from '@score/contract'
import { apiFetch } from '../../data/api.ts'
import { partsOfKey, type FolderKey } from './tabs-model.ts'

// Git, reviews and the author of commits (contract section 30). A write names the folder's real path and what the person saw.

const baseOf = (ref: string) => `code/folders/${encodeURIComponent(ref)}`
const git = (key: FolderKey, tail: string, extra = '') => {
  const { ref, root } = partsOfKey(key)
  return `${baseOf(ref)}/git/${tail}?root=${encodeURIComponent(root)}${extra}`
}
/** `id`: the same for the same press, so an answer that got lost doesn't do it twice. */
const post = (path: string, body: unknown, id: string) =>
  apiFetch(path, {
    ...{ method: 'POST', body: JSON.stringify(body) },
    headers: { 'Idempotency-Key': id },
  })

export const readDiff = async (
  key: FolderKey,
  path: string,
  staged: boolean,
  signal: AbortSignal,
) =>
  GitDiffSchema.parse(
    await apiFetch(git(key, 'diff', `&path=${encodeURIComponent(path)}&staged=${staged ? 1 : 0}`), {
      signal,
    }),
  )
export const stageFiles = async (key: FolderKey, on: boolean, body: GitFilesRequest, id: string) =>
  GitStateSchema.parse(await post(git(key, on ? 'stage' : 'unstage'), body, id))
export const discardFiles = async (key: FolderKey, body: GitFilesRequest, id: string) =>
  GitDiscardedSchema.parse(await post(git(key, 'discard'), body, id))
export const readDiscarded = async (key: FolderKey, signal: AbortSignal) =>
  GitDiscardedListSchema.parse(await apiFetch(git(key, 'discarded'), { signal })).discarded
export const undoDiscard = async (key: FolderKey, undo: string, id: string) =>
  GitStateSchema.parse(await post(git(key, 'undo'), { id: undo }, id))
export const commitFiles = async (key: FolderKey, body: GitCommitRequest, id: string) =>
  GitCommittedSchema.parse(await post(git(key, 'commit'), body, id))
export const switchBranch = async (key: FolderKey, body: GitSwitchRequest, id: string) =>
  GitStateSchema.parse(await post(git(key, 'switch'), body, id))
/** Only makes the question. */
export const askRemote = async (
  key: FolderKey,
  way: 'push' | 'pull',
  body: GitRemoteRequest,
  id: string,
) => CodeAskSchema.parse(await post(git(key, way), body, id))

export const readAuthor = async (signal?: AbortSignal) =>
  CodeAuthorAnswerSchema.parse(await apiFetch('code/author', signal ? { signal } : {})).author
export const saveAuthor = async (author: CodeAuthor) =>
  CodeAuthorAnswerSchema.parse(
    await apiFetch('code/author', { method: 'PUT', body: JSON.stringify(author) }),
  ).author

export const readReviews = async (ref: string, signal: AbortSignal) =>
  CodeReviewListSchema.parse(await apiFetch(`${baseOf(ref)}/reviews`, { signal })).reviews
export const askReview = async (ref: string, body: CodeReviewRequest, id: string) =>
  CodeReviewSchema.parse(await post(`${baseOf(ref)}/reviews`, body, id))
/** Those of every file: what a review found is among them. */
export const readAllComments = async (ref: string, signal: AbortSignal) =>
  CodeCommentListSchema.parse(await apiFetch(`${baseOf(ref)}/comments`, { signal })).comments
