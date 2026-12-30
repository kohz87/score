import {
  MessagePageSchema,
  type AppCheckRequest,
  type AppFile,
  type Message,
} from '@score/contract'
import { createContext } from 'react'
import { apiFetch } from '../../data/api.ts'

/** The chat beside the panel in which a file is open: an app is made from a file of a message. Null: no chat is known. */
export const ChatOfFile = createContext<{ roomId: string } | null>(null)

/** A file that is open in the panel. */
export interface OpenFile {
  /** `draft:<message>:<path or upload>` when a message handed it over. */
  id: string
  agentId: string | null
  target:
    | { kind: 'workspace'; path: string; folder?: string | undefined }
    | { kind: 'document'; mediaId: string }
    | { kind: 'typed'; messageId: string; block: number }
}

export function appFileOf({ agentId, target }: OpenFile): AppFile | null {
  if (target.kind === 'typed')
    return { kind: 'typed', messageId: target.messageId, block: target.block }
  if (target.kind === 'document') return { kind: 'document', mediaId: target.mediaId }
  const { path, folder } = target
  return agentId === null
    ? null
    : { kind: 'workspace', agentId, path, ...(folder ? { folder } : {}) }
}

/** The message a file was handed over in; null for one that was opened by its name. */
export function messageOf({ id, target }: OpenFile): string | null {
  if (target.kind === 'typed') return target.messageId
  const end = `:${target.kind === 'workspace' ? target.path : target.mediaId}`
  return id.startsWith('draft:') && id.endsWith(end) && id.length > 'draft:'.length + end.length
    ? id.slice('draft:'.length, -end.length)
    : null
}

/** Of a file that a message only names: the agent's newest message, else the newest of the person's own. */
export function newestOf(messages: readonly Message[], agentId: string | null): string | null {
  let mine: Message | null = null
  let theirs: Message | null = null
  for (const message of messages) {
    const newer = (one: Message | null) => one === null || message.createdAt > one.createdAt
    if (message.streaming) continue
    if (message.author.kind === 'you' && newer(mine)) mine = message
    if (message.author.kind === 'agent' && message.author.agentId === agentId && newer(theirs))
      theirs = message
  }
  return (theirs ?? mine)?.id ?? null
}

/** What a request names (contract section 29); null when the chat has no message to name. */
export async function sourceOf(
  roomId: string,
  file: OpenFile,
  etag: string | null,
): Promise<AppCheckRequest | null> {
  const what = appFileOf(file)
  if (!what) return null
  let messageId = messageOf(file)
  if (messageId === null) {
    const path = `rooms/${encodeURIComponent(roomId)}/messages?limit=50&all=1`
    messageId = newestOf(MessagePageSchema.parse(await apiFetch(path)).items, file.agentId)
  }
  return messageId === null
    ? null
    : { roomId, messageId, file: what, etag: what.kind === 'workspace' ? etag : null }
}
