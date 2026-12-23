import type { DeskId } from '../types.ts'

// Which places the pages of a desk asked for, as its browser says on the control line. Chrome calls its maker by itself,
// and no page asked for that; the proxy refuses it quietly (R6-4e).

/** The request can reach the proxy before the control line tells of it. */
const WAIT_MS = 1_000
/** A request in a long queue of Chrome's still comes in this time; whatever comes later was told again. */
const COUNTS_MS = 60_000
/** A page decides how many there are. */
const PLACES = 1_000

export interface AskedHosts {
  /** For `BrowserDeps.onRequest`. A site is written as `hostKeyOf` does. */
  note(desk: DeskId, site: string): void
  /** For `DeskProxyDeps.asked`: yes at once, or when it is told within a second. */
  asked(desk: DeskId, site: string): Promise<boolean>
  /** The desk went off. Whoever waits gets a no. */
  forget(desk: DeskId): void
}

interface Asked {
  at: Map<string, number>
  waiting: Set<{ site: string; end(yes: boolean): void }>
}

export function createAskedHosts(now: () => number = Date.now, waitMs = WAIT_MS): AskedHosts {
  const desks = new Map<DeskId, Asked>()
  const of = (id: DeskId): Asked => {
    let desk = desks.get(id)
    if (!desk) desks.set(id, (desk = { at: new Map(), waiting: new Set() }))
    return desk
  }
  return {
    note(id, site) {
      const { at, waiting } = of(id)
      // The newest is last, so the first is the one to drop.
      at.delete(site)
      at.set(site, now())
      if (at.size > PLACES) at.delete(at.keys().next().value!)
      for (const one of waiting) if (one.site === site) one.end(true)
    },
    asked(id, site) {
      const { at, waiting } = of(id)
      const age = now() - (at.get(site) ?? -Infinity)
      if (age >= 0 && age < COUNTS_MS) return Promise.resolve(true)
      return new Promise((resolve) => {
        const one = {
          site,
          end(yes: boolean) {
            clearTimeout(timer)
            waiting.delete(one)
            resolve(yes)
          },
        }
        const timer = setTimeout(() => one.end(false), waitMs)
        waiting.add(one)
      })
    },
    forget(id) {
      for (const one of desks.get(id)?.waiting ?? []) one.end(false)
      desks.delete(id)
    },
  }
}
