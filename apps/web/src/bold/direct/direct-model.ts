import type { Job, Message } from '@score/contract'

/** Whether an outside app started this chat through a trigger (RT.U3-16). A source without a kind is a trigger's. */
export const isCall = (chat: Job): boolean =>
  chat.source !== null && (chat.source.kind ?? 'trigger') === 'trigger'
const isOver = (chat: Job): boolean => chat.state === 'done' || chat.state === 'closed'
/**
 * The call its agent has now; the next ones wait for it to end. One that broke off stays open beside it (RT.U3-18): the one at
 * work goes before it, then the newest.
 */
export const openCall = (chats: readonly Job[]): Job | null =>
  chats
    .filter((chat) => isCall(chat) && !isOver(chat))
    .sort(
      (a, b) =>
        Number(b.activeAgents.length > 0) - Number(a.activeAgents.length > 0) ||
        Number(b.state === 'working') - Number(a.state === 'working') ||
        b.createdAt.localeCompare(a.createdAt),
    )[0] ?? null

/** The app whose call this message is: it opens the call's job, made with it, and stands there under the person's name. */
export function calledBy(message: Message, chats: readonly Job[]): string | undefined {
  if (message.author.kind !== 'you') return undefined
  const job = chats.find((chat) => chat.id === message.jobId)
  return job && isCall(job) && job.createdAt === message.createdAt ? job.source!.app : undefined
}

export function chatDay(iso: string): string {
  const date = new Date(iso)
  const now = new Date()
  if (date.toDateString() === now.toDateString()) return 'Today'
  const yesterday = new Date(now)
  yesterday.setDate(now.getDate() - 1)
  if (date.toDateString() === yesterday.toDateString()) return 'Yesterday'
  return date.toLocaleDateString([], { month: 'short', day: 'numeric' })
}

/** A default thread nobody wrote in is plumbing, not a chat: it stays out of the lists. */
export function listedChats(chats: readonly Job[]): Job[] {
  return chats.filter((chat) => !(chat.isDefault && chat.messageCount === 0))
}

export function matchesChat(chat: Job, query: string): boolean {
  const needle = query.trim().toLowerCase()
  if (!needle) return true
  return `${chat.title}\n${chat.summary ?? ''}`.toLowerCase().includes(needle)
}

/**
 * The chat the composer writes into (3.22.0: a one-to-one is one conversation, its chats are topics): the one the
 * address names, else the newest chat that is still open, else the room's own thread. An app's job is never it unless it was
 * opened: what the person writes must not land among an outsider's text.
 */
export function currentChat(chats: readonly Job[], chatId: string | null) {
  const picked = chatId ? chats.find((chat) => chat.id === chatId) : undefined
  const open = [...chats]
    .filter((chat) => !chat.isDefault && !isOver(chat) && !isCall(chat))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id))[0]
  const current = picked ?? open ?? chats.find((chat) => chat.isDefault)
  return { picked, current }
}
