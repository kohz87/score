import { SearchQuery } from '@codemirror/search'
import type { EditorState } from '@codemirror/state'

interface Wanted {
  search: string
  replace: string
  matchCase: boolean
  wholeWord: boolean
  regexp: boolean
}
/**
 * The editor's search takes signs that only look alike for the same, as a space and one that doesn't break: "Replace all" would
 * change both, and the search in all files finds one (NEW U4-13f).
 */
export function queryOf({ search, replace, matchCase, wholeWord, regexp }: Wanted): SearchQuery {
  const same = (text: string) => (matchCase ? text : text.toLowerCase())
  const wanted = same(search)
  return new SearchQuery({
    ...{ search, replace, regexp, literal: !regexp, caseSensitive: matchCase, wholeWord },
    ...(!regexp && { test: (match: string) => same(match) === wanted }),
  })
}

export interface Hit {
  from: number
  to: number
}
/** More are found and replaced, but not counted. */
export const COUNTED = 10_000

export function hitsIn(state: EditorState, query: SearchQuery): Hit[] {
  const hits: Hit[] = []
  const cursor = query.getCursor(state)
  for (let next = cursor.next(); !next.done && hits.length <= COUNTED; next = cursor.next())
    hits.push({ from: next.value.from, to: next.value.to })
  return hits
}

/** "3 of 12" where the cursor is on one of them, else how many there are. */
export function hitWords(hits: readonly Hit[], { from, to }: Hit): string {
  if (hits.length === 0) return 'Nothing found'
  let low = 0
  for (let high = hits.length; low < high;) {
    const middle = (low + high) >> 1
    if (hits[middle]!.from < from) low = middle + 1
    else high = middle
  }
  const all = hits.length > COUNTED ? `more than ${COUNTED.toLocaleString('en-US')}` : hits.length
  if (hits[low]?.from === from && hits[low]?.to === to) return `${low + 1} of ${all}`
  return hits.length === 1 ? '1 hit' : `${all} hits`
}
