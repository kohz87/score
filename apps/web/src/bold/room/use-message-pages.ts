import { useCallback, useMemo, useState } from 'react'
import { usePendingDeletes } from '../../routes/chat/message-deletion.ts'
import { chatRun } from './chat-run.ts'
import { pageKey, type PageState } from './room-message-pages.tsx'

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
  const run = useMemo(
    () => chatRun(refs.map((ref) => ({ ref, data: pages[pageKey(ref)]?.data }))),
    [pages, refs],
  )
  const hidden = usePendingDeletes().hidden
  const items = useMemo(() => run.items.filter((message) => !hidden.has(message.id)), [run, hidden])
  return { pages, onPage, allItems: run.items, gaps: run.gaps, cursor: run.cursor, items }
}
