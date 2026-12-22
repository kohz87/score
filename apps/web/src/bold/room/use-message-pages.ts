import type { Message } from '@score/contract'
import { useCallback, useMemo, useState } from 'react'
import { usePendingDeletes } from '../../routes/chat/message-deletion.ts'
import { pageKey, type PageState } from './room-message-pages.tsx'

/** Oldest first; messages of one moment by id. Times are ISO strings of one form, so plain comparison orders them. */
const byTime = (a: Message, b: Message) =>
  a.createdAt === b.createdAt ? a.id.localeCompare(b.id) : a.createdAt < b.createdAt ? -1 : 1

/** The pages as one conversation: each message once (the later page wins), oldest first. */
export function mergePages(pages: readonly (PageState | undefined)[]): Message[] {
  const byId = new Map<string, Message>()
  for (const page of pages)
    for (const message of page?.data?.items ?? []) byId.set(message.id, message)
  return [...byId.values()].sort(byTime)
}

/**
 * The state of a chat's loaded pages, named by their cursors, and their messages as one list. The stream and the side
 * panel read the same pages through this. `items` leaves out the messages being deleted.
 */
export function useMessagePages(refs: readonly (string | null)[]) {
  const [pages, setPages] = useState<Record<string, PageState>>({})
  const onPage = useCallback((key: string, state: PageState) => {
    setPages((current) => {
      const previous = current[key]
      if (
        previous &&
        previous.data === state.data &&
        previous.status === state.status &&
        previous.error === state.error
      )
        return current
      return { ...current, [key]: state }
    })
  }, [])
  const allItems = useMemo(() => mergePages(refs.map((ref) => pages[pageKey(ref)])), [pages, refs])
  const hidden = usePendingDeletes().hidden
  const items = useMemo(
    () => allItems.filter((message) => !hidden.has(message.id)),
    [allItems, hidden],
  )
  return { pages, onPage, allItems, items }
}
