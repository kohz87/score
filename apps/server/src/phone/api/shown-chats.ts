import type { DatabaseSync } from 'node:sqlite'
import { isChatShown } from '../../domain/shown-chats.ts'
import { HttpError } from '../../errors.ts'

/** For the list, reading, writing, Stop, files and the stream of a phone. */
export { isChatShown }
export function assertChatShown(sqlite: DatabaseSync, chatId: string): void {
  if (!isChatShown(sqlite, chatId))
    throw new HttpError(404, 'not_found', 'Couldn’t find that chat.')
}
/** For a card or a task that came from a chat: null when the phone couldn't open it. */
export const shownChat = (sqlite: DatabaseSync, chatId: string | null): string | null =>
  chatId !== null && isChatShown(sqlite, chatId) ? chatId : null
