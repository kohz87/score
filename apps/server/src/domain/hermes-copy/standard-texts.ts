import { createHash } from 'node:crypto'

/**
 * SHA-256 of each `SOUL.md` that Hermes writes by itself, as `soulHash` makes it. Only the hashes are kept here, not the texts.
 * While the list is empty, such a text is copied like one the person wrote: nothing is lost by a missing entry.
 */
export const STANDARD_SOULS: ReadonlySet<string> = new Set([])

/** Of the text with one kind of line end and nothing around it. */
export const soulHash = (text: string): string =>
  createHash('sha256').update(text.replace(/\r\n?/g, '\n').trim()).digest('hex')
