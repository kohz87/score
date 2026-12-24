/**
 * The Score mark, "Five lines" (decision 213): an S from the five lines of a staff, in a square of 64. The one place that knows
 * its shape: the rail, the first run and `scripts/make-pwa-icons.mjs` draw from it.
 */
export const MARK_WIDTH = 6.4
/** The square around the mark without its margin. */
export const MARK_BOX = '8 8 48 48'
export const MARK_LINES: ReadonlyArray<{ d: string; accent: boolean }> = [
  { d: 'M23 13H48', accent: true },
  { d: 'M15 22.5H27', accent: false },
  { d: 'M21 32H43', accent: false },
  { d: 'M37 41.5H49', accent: false },
  { d: 'M16 51H41', accent: true },
]
