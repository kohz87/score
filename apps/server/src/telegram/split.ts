import { TEXT_MAX, type Entity } from './api.ts'

// A long text in pieces that Telegram takes (RT.U5-2, 4). It counts characters after parsing; Score counts UTF-16 units, which
// are never fewer. Only plain text goes there, so nothing is parsed.

const letters = new Intl.Segmenter('en', { granularity: 'grapheme' })
const LINK = /\b[a-z][a-z0-9+.-]*:\/\/[^\s<>"]+/gi

/** Where a piece of at most `max` may end: at a paragraph, a line, a space, else between two letters, never in a link. */
function endOf(text: string, max: number): number {
  const window = text.slice(0, max + 1)
  // A link that begins in this piece and doesn't end in it begins the next one, unless it is all there is.
  let limit = max
  for (const { index, 0: link } of text.slice(0, max * 2).matchAll(LINK))
    if (index <= max && index + link.length > max && index > 0) limit = Math.min(limit, index)
  const from = Math.floor(limit / 2)
  for (const at of ['\n\n', '\n', ' ']) {
    const found = window.lastIndexOf(at, limit - at.length)
    // A mark that stands on the white space stays with it.
    if (found >= from && !/^[\p{M}\u200d]/u.test(text.slice(found + at.length)))
      return found + at.length
  }
  let end = 0
  for (const { index, segment } of letters.segment(text.slice(0, limit + 64))) {
    if (index + segment.length > limit) break
    end = index + segment.length
  }
  if (end > 0) return end
  // One letter with more marks on it than fit: between two of its characters, never inside one.
  const half = text.charCodeAt(limit - 1)
  return half >= 0xd800 && half <= 0xdbff && limit > 1 ? limit - 1 : limit
}

/** Put together, the pieces are the text, but for the white space where they meet. */
export function pieces(text: string, max = TEXT_MAX): string[] {
  const found: string[] = []
  let rest = text.trim()
  while (rest.length > max) {
    const end = endOf(rest, max)
    const piece = rest.slice(0, end).trimEnd()
    if (piece) found.push(piece)
    rest = rest.slice(end).trimStart()
  }
  if (rest) found.push(rest)
  return found
}

/**
 * Whatever Telegram could turn into something to press, by its own rules: addresses, mail addresses, names, commands, hashtags
 * and numbers. Marked as code it is shown as it is written. A word too many loses nothing.
 */
const PRESSED =
  /\S*(?:[\p{L}\p{N}]\.\p{L}|:\/\/|[@#$/]\p{L}|xn--)\S*|\S*(?:\d{1,3}\.){3}\d\S*|\+?\d[\d\s().-]{5,}\d/gu
/** Telegram reads no more marks than this in one message, and leaves the rest of them out. */
const MARKS_MOST = 100
export function asWritten(text: string): Entity[] {
  const found = [...text.matchAll(PRESSED)].map(({ index, 0: { length } }) => ({ type: 'code', offset: index, length }) as const) // prettier-ignore
  return found.length > MARKS_MOST ? [{ type: 'code', offset: 0, length: text.length }] : found
}
