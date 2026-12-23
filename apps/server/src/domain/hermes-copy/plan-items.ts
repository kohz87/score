import { type CopyItem, type CopyPart } from '@score/contract'
import { createHash } from 'node:crypto'

// How the plan says what becomes of one thing: always with a word when it isn't copied as it is.

/** What `redactKeys` leaves in the place of a key; the reader took them out. */
const REMOVED = '[redacted]'
export const KEY_REMOVED = 'A key was removed from this text.'
/** For one of several texts. */
export const keyRemovedFrom = (path: string) => `A key was removed from “${path}”.`

export type Parts = Record<CopyPart, { items: CopyItem[]; failed: string | null }>
export type Mapped = Pick<CopyItem, 'result' | 'why'>

/** `why` holds sentences; `texts` are looked through for removed keys when they aren't what is shown. */
export function itemOf(
  given: { id: string; label: string; text?: string | null; texts?: readonly string[] },
  result: CopyItem['result'],
  why: readonly (string | null)[] = [],
): CopyItem {
  const { id, label, text = null } = given
  const keys = (given.texts ?? [text ?? '']).some((one) => one.includes(REMOVED))
  const said = why.filter((one) => one !== null)
  const told = said.some((one) => one.includes('A key was removed from '))
  const reasons = keys && !told ? [...said, KEY_REMOVED] : said
  return {
    ...{ id, label, text, bytes: Buffer.byteLength(text ?? '') },
    result: keys && result === 'copied' ? 'changed' : result,
    why: reasons.length > 0 ? reasons.join(' ') : null,
  }
}

export const hashOf = (text: string): string => createHash('sha256').update(text).digest('hex')

/** Ids that say the same of the same thing at the next look, so that a tick stays where it was. */
export function idMaker(): (wanted: string) => string {
  const used = new Set<string>()
  return (wanted) => {
    const base = wanted !== '' && wanted.length <= 200 ? wanted : hashOf(wanted)
    let id = base
    for (let n = 2; used.has(id); n += 1) id = `${base}~${n}`
    used.add(id)
    return id
  }
}

/** The first line, for a list. */
export function labelOf(text: string): string {
  const line = Array.from(text.trim().split(/[\r\n]/, 1)[0]!)
  return line.length > 80 ? `${line.slice(0, 79).join('')}…` : line.join('')
}
