import {
  ChatShorteningsSchema,
  ShorteningSummarySchema,
  type ChatShortening,
} from '@score/contract'
import { queryOptions } from '@tanstack/react-query'
import { createContext, type ReactNode } from 'react'
import { apiFetch } from '../../data/api.ts'
import { defineStreamQuery } from '../../data/resync.ts'

export interface Shortenings {
  items: ChatShortening[]
  /** Several agents are in the room, so a line names its own. */
  several: boolean
  /** Something was told of one: they have to be read again. */
  stale: boolean
}

/** Where the chats of a room were shortened. They stand beside the messages, never in one. */
export const shorteningsQuery = (roomId: string) =>
  defineStreamQuery<Shortenings>({
    key: ['chat', 'shortenings', roomId],
    async fetch(signal) {
      const { asOfSeq, ...told } = ChatShorteningsSchema.parse(
        await apiFetch(`rooms/${encodeURIComponent(roomId)}/shortenings`, { signal }),
      )
      return { asOfSeq, data: { ...told, stale: false } }
    },
    types: ['session.compacted'],
    // One in the room of a goal belongs to the goal's chat too, so every one counts.
    reduce: (data) => (data.stale ? data : { ...data, stale: true }),
  })

/** It never changes, so it is read once, when somebody opens it. */
export const keptQuery = (id: string) =>
  queryOptions({
    queryKey: ['chat', 'shortening', id],
    queryFn: async ({ signal }) =>
      ShorteningSummarySchema.parse(
        await apiFetch(`shortenings/${encodeURIComponent(id)}`, { signal }),
      ).summary,
    staleTime: Infinity,
  })

/** The size before and after, in the words of the line; null: neither is known. */
export function sizesOf({
  before,
  after,
}: Pick<ChatShortening, 'before' | 'after'>): string | null {
  if (before === null) return null
  return after === null ? `it was ${before}% full` : `${before}% → ${after}%`
}

/** What stands within the text of a reply, by its message: after how many characters, and what. */
export type WithinReplies = ReadonlyMap<string, readonly { at: number; node: ReactNode }[]>
export const WithinRepliesContext = createContext<WithinReplies>(new Map())
