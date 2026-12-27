import { APP_FACTS_MAX, type MemoryItem, type MemoryPage } from '@score/contract'

/** Pages of one memory. Ten times as many as hold all that a phone is shown, of ten facts each. */
const PAGES_MAX = 50

/** What an agent remembers elsewhere, page by page. A page without facts, or one that names itself as the next, never goes on for ever. */
export async function allPages(
  page: (cursor: string | null) => Promise<MemoryPage>,
): Promise<MemoryItem[]> {
  const items: MemoryItem[] = []
  const seen = new Set<string>()
  let cursor: string | null = null
  for (let n = 0; n < PAGES_MAX && items.length < APP_FACTS_MAX; n += 1) {
    const { items: more, nextCursor }: MemoryPage = await page(cursor)
    items.push(...more)
    if (nextCursor === null || seen.has(nextCursor)) break
    seen.add(nextCursor)
    cursor = nextCursor
  }
  return items
}
