import { DirectChatsResponseSchema } from '@score/contract'
import { apiFetch } from '../../data/api.ts'
import { loadDraft, saveDraft } from '../../routes/chat/composer-model.ts'
import { createDirectChat } from '../direct/direct-queries.ts'

// The ways into Code and out of it (RT.U4-7).

/** The page with one folder open, and in it a file at a line. */
export function codeLink(ref: string, path?: string, line?: number): string {
  const search = new URLSearchParams({
    ...(path === undefined ? {} : { path }),
    ...(line === undefined ? {} : { line: String(line) }),
  }).toString()
  return `/b/code/${encodeURIComponent(ref)}${search && `?${search}`}`
}

export const aboutWords = (path: string) => `About ${path}: `
export const draftAbout = (agentId: string, path: string) => draftFor(agentId, aboutWords(path))

/** Begins a message in the agent's direct chat. What the person was writing there stays (fixed-bugs-1 #28). */
export async function draftFor(agentId: string, words: string): Promise<void> {
  const { room } = DirectChatsResponseSchema.parse(
    await apiFetch(`agents/${encodeURIComponent(agentId)}/direct`),
  )
  const roomId = room?.id ?? (await createDirectChat(agentId)).roomId
  if (loadDraft(roomId).trim() === '') saveDraft(roomId, words)
}

type Remembered = 'folder' | `${'sendTo' | 'reviewer' | 'discarded'}.${string}`
/** Small things kept on this device: the folder opened last, whom comments and reviews went to, which ways back are hidden. */
export function remembered(what: Remembered): string | null {
  try {
    return window.localStorage.getItem(`score.code.${what}`)
  } catch {
    return null
  }
}
export function remember(what: Remembered, value: string): void {
  try {
    window.localStorage.setItem(`score.code.${what}`, value)
  } catch {
    // Without storage the first one is chosen next time.
  }
}
