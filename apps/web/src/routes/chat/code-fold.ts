// Long code in a chat folds (RT.U1-25). What is folded is only out of sight: the whole code stays in the page, so that
// find in page, a selection and a print have all of it.

/** A block folds when it has more lines than this … */
export const FOLDS_OVER = 16
/** … and shows this many then (code-fold.css has the same number). */
export const SHOWN = 10

export const linesOf = (code: string) => code.split('\n').length

type Hit = { messageId: string; snippet: string }
type Found = { key: string; line: number }

/** What the person opened (true) or folded again (false), for as long as Score is open. */
const kept = new Map<string, boolean>()
/** The search result that was opened last, until the code it is in has been drawn. */
let hit: Hit | null = null
let found: Found | null = null
const listeners = new Set<() => void>()
const changed = () => listeners.forEach((listener) => listener())

export const codeFolds = {
  subscribe(listener: () => void) {
    listeners.add(listener)
    return () => void listeners.delete(listener)
  },
  /** Undefined for a block the person hasn't touched. */
  open: (key: string | null) => (key === null ? undefined : kept.get(key)),
  set(key: string, open: boolean) {
    kept.set(key, open)
    if (found?.key === key) found = null
    changed()
  },
  hit: () => hit,
  /** A search result is opened: `snippet` has its words between `[[` and `]]`. */
  seek(messageId: string, snippet: string) {
    hit = { messageId, snippet }
    found = null
    changed()
  },
  /** The line of the search result, when it is in this block. */
  found: (key: string | null) => (key !== null && found?.key === key ? found.line : null),
  /** The result is in line `line` of this block, which opens when that line is folded away. */
  arrive(key: string, line: number, folds: boolean) {
    hit = null
    found = { key, line }
    if (folds && line >= SHOWN) kept.set(key, true)
    changed()
  },
}

/** Marks and spaces aside: code has brackets of its own, and the words come cut at both ends. */
const plain = (text: string) => text.replace(/[[\]\s]/g, '')

/** The line of `code` (from 0) that a search result shows, or null when its words stand elsewhere in the message. */
export function lineOfHit(code: string, snippet: string): number | null {
  const marked = snippet
    .replace(/^…|…$/g, '')
    .split('\n')
    .filter((line) => line.includes('[['))
    .map(plain)
    .filter((line) => line !== '')
  if (marked.length === 0) return null
  const at = code.split('\n').findIndex((line) => plain(line).includes(marked[0]!))
  return at < 0 ? null : at
}
