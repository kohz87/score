import type { AgentSummary, Message, RoomVersion } from '@score/contract'
import { useEffect, useLayoutEffect, useMemo, type ReactNode } from 'react'
import { roomChatMessagesQuery } from '../room/chat-page-queries.ts'
import { MessageEditBox, type MessageGone } from './MessageEditBox.tsx'
import { textOf } from './edit-model.ts'
import { editOf, editSent, leaveRoom, useEditedMessages } from './edit-store.ts'

/**
 * The list with every message that is being edited in it, at its own time, also when the chat no longer has it: its own
 * rewind took it back, someone removed it, or its page isn't loaded.
 */
export function withEdited(items: Message[], edited: readonly Message[]): Message[] {
  const missing = edited.filter((message) => !items.some((item) => item.id === message.id))
  if (missing.length === 0) return items
  const next = [...items]
  for (const message of missing) {
    const at = next.findIndex((item) => item.createdAt > message.createdAt)
    next.splice(at === -1 ? next.length : at, 0, message)
  }
  return next
}

/** Whether, and how, the message went away under the edit. `more`: there are older messages that aren't loaded. */
export function goneFrom(
  message: Message,
  items: readonly Message[],
  versions: readonly RoomVersion[],
  more: boolean,
): MessageGone {
  const here = items.find((item) => item.id === message.id)
  if (here) return here.editedBy ? 'changed' : null
  const version = versions.find((item) => item.anchorId === message.id && item.mode === 'edit')
  // Taken back by an edit that isn't posted yet: the correction can still take its place.
  if (version) return version.replacedBy ? 'changed' : null
  if (more && (items.length === 0 || message.createdAt < items[0]!.createdAt)) return null
  return 'removed'
}

/** The messages being edited in a chat, for its stream. */
export function useMessageEdits({
  roomId,
  agents,
  versions,
  items,
  loaded,
  more,
  defaultJobId,
}: {
  roomId: string
  agents: AgentSummary[]
  versions: RoomVersion[]
  /** Oldest first. */
  items: Message[]
  loaded: boolean
  more: boolean
  defaultJobId: string | null
}): { shown: Message[]; boxOf: (messageId: string) => ReactNode } {
  const edited = useEditedMessages(roomId)
  const messagesKey = useMemo(
    () => roomChatMessagesQuery(roomId, null, defaultJobId).key,
    [defaultJobId, roomId],
  )
  // The stream can bring the correction before the answer to the post does, or when that answer was lost: then it is sent.
  useLayoutEffect(() => {
    if (edited.length === 0) return
    for (const item of items) {
      const edit = item.edits ? editOf(item.edits) : undefined
      if (!edit?.post || item.id.startsWith('pending-')) continue
      if (textOf(item).trim() !== edit.text.trim()) continue
      const id = edit.message.id
      const focused =
        document.activeElement?.closest<HTMLElement>('[data-edit-of]')?.dataset.editOf === id
      editSent(id, item.id, focused, null)
    }
  }, [edited, items])
  useEffect(() => () => leaveRoom(roomId), [roomId])
  const shown = useMemo(() => withEdited(items, edited), [items, edited])
  return {
    shown,
    boxOf: (messageId) => {
      const message = edited.find((one) => one.id === messageId)
      return message ? (
        <MessageEditBox
          messageId={messageId}
          agents={agents}
          messagesKey={messagesKey}
          gone={loaded ? goneFrom(message, items, versions, more) : null}
        />
      ) : undefined
    },
  }
}
