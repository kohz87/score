import { redactKeys } from '../redact-keys.ts'
import type { PageState } from './browser/types.ts'
import type { DeskId } from './types.ts'

// Which page stands on a desk's picture. The picture and the browser's word come by two ways, so the word can be ahead of
// the picture: then nothing is said rather than the wrong site (invariant R6-9b).

/** A new page that looks exactly like the one before draws nothing. After this long the picture counts as its own. */
export const SAME_PICTURE_MS = 2000

export interface PagesShown {
  /** The address for the picture with this number, or null while nobody can be sure. */
  address(id: DeskId, picture: number, page: Pick<PageState, 'address' | 'loading'>): string | null
}

export function createPagesShown(now: () => number): PagesShown {
  /** `picture`: the newest one seen while the page before was still the browser's word. */
  const desks = new Map<DeskId, { address: string; picture: number; since: number }>()
  return {
    address(id, picture, { address, loading }) {
      const known = desks.get(id)
      if (known?.address !== address) desks.set(id, { address, picture, since: now() })
      if (loading || address === '') return null
      const page = desks.get(id)!
      if (page.picture === picture && now() - page.since < SAME_PICTURE_MS) return null
      return redactKeys(address)
    },
  }
}
