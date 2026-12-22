import { Places } from '../places.ts'

/** How many helpers work at once, for all agents of this server. */
export const HELPER_PLACES = 8

/**
 * The helpers' own places, first come, first served. A turn keeps its place while its helpers work, and a helper needs no
 * other place than one of these, so nobody waits for somebody who waits for them.
 */
export const helperPlaces = (): Places => new Places(HELPER_PLACES)

/** Tells a turn when all its helpers that aren't finished wait for the person: only then its working time stands still. */
export class AllWaiting {
  private readonly left: Set<string>
  private readonly asking = new Set<string>()
  private told = false
  private readonly tell: (on: boolean) => void
  constructor(helpers: Iterable<string>, tell: (on: boolean) => void) {
    this.left = new Set(helpers)
    this.tell = tell
  }
  waits(helper: string, on: boolean): void {
    this.held([helper], on)
  }
  /** They may not start yet, because so many of this call are at work already. So only those count for the time. */
  held(helpers: Iterable<string>, on: boolean): void {
    for (const helper of helpers)
      if (on && this.left.has(helper)) this.asking.add(helper)
      else this.asking.delete(helper)
    this.look()
  }
  finished(helper: string): void {
    this.left.delete(helper)
    this.asking.delete(helper)
    this.look()
  }
  private look(): void {
    const all = this.left.size > 0 && this.asking.size === this.left.size
    if (all === this.told) return
    this.told = all
    this.tell(all)
  }
}
