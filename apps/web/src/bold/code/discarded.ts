import type { GitDiscardedList } from '@score/contract'
import { remember, remembered } from './code-links.ts'

// What was discarded and can still be had back. The server lists it, for 7 days and for every browser; "×" hides one of them on
// this device alone (RT.U4-11).

export type Discarded = GitDiscardedList['discarded'][number]

export function hiddenIn(root: string): readonly string[] {
  try {
    const kept: unknown = JSON.parse(remembered(`discarded.${root}`) ?? '[]')
    return Array.isArray(kept) ? kept.filter((one) => typeof one === 'string') : []
  } catch {
    return []
  }
}
/** Only those that the list still has are worth keeping. */
export function hide(root: string, id: string, list: readonly Discarded[]): readonly string[] {
  const hidden = [id, ...hiddenIn(root).filter((one) => list.some((other) => other.id === one))]
  remember(`discarded.${root}`, JSON.stringify(hidden))
  return hidden
}
