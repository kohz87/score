import type { AgentQuestion, Approval, Message, Room } from '@score/contract'
import { groupNeedsYou } from '../../chats/chat-model.ts'
import { messageText } from '../../room/message-model.ts'

// What the line over the bar says of a board's chat with one agent (RT.U3-15). Pure.

export type Talk =
  | { is: 'working'; replies: string[] }
  /** Asked, and nothing has come yet. */
  | { is: 'asked' }
  | { is: 'answered'; id: string; words: string }

const LETTERS = 240

/** An answer in one line, without the marks of its formatting. */
export function inShort(text: string): string {
  const line = text
    .replace(/^\s*(?:```.*|#{1,6}\s+|[-*+]\s+|>\s?)/gm, '')
    .replace(/\[([^\]\n]*)\]\([^)\n]*\)/g, '$1')
    .replace(/\*\*|__|`/g, '')
    .replace(/\s+/g, ' ')
    .trim()
  const letters = Array.from(line.slice(0, LETTERS * 2))
  return letters.length > LETTERS ? `${letters.slice(0, LETTERS).join('')}…` : line
}

/** `messages`: newest first. */
export function talkOf(messages: readonly Message[]): Talk | null {
  const byAgent = messages.filter(({ author }) => author.kind === 'agent')
  const replies = byAgent.filter(({ streaming }) => streaming).map(({ id }) => id)
  if (replies.length) return { is: 'working', replies }
  const [last] = messages
  if (!last) return null
  if (last.author.kind === 'you') return { is: 'asked' }
  const asked = messages.findIndex(({ author }) => author.kind === 'you')
  const since = (asked < 0 ? messages : messages.slice(0, asked)).filter(
    ({ author }) => author.kind === 'agent',
  )
  const newest = since[0]
  if (!newest) return null
  const words = since.map((message) => inShort(messageText(message))).find(Boolean)
  return { is: 'answered', id: newest.id, words: words ?? '' }
}

/** Its agent asks something in this chat of a board; a request that names no chat is said elsewhere, not on a board. */
export const asksIn = (room: Room, approvals: Approval[], questions: AgentQuestion[]): boolean =>
  groupNeedsYou(
    room,
    [],
    approvals.filter(({ refs }) => refs.some((ref) => ref.kind === 'room')),
    questions,
  )
