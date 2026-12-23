import { Places } from '../places.ts'
import type { TurnPlace } from '../types.ts'

/** How many helpers work at once, for all agents of this server. */
export const HELPER_PLACES = 8

/**
 * The helpers' own places, first come, first served. A helper that works has one, and so has its turn (`ParentPlace`). Who waits
 * takes the turn's place first, and only then one of these: so whoever has one of these waits for no other place.
 */
export const helperPlaces = (): Places => new Places(HELPER_PLACES)

/** The place of a turn while its helpers work. It is given back when all of them wait for the person. */
export class ParentPlace {
  private back: Promise<void> = Promise.resolve()
  private readonly place: TurnPlace | null
  private readonly signal: AbortSignal
  /** `signal`: the turn's. */
  constructor(place: TurnPlace | null, signal: AbortSignal) {
    this.place = place
    this.signal = signal
  }
  waits(on: boolean): void {
    if (!this.place) return
    if (on) return this.place.give()
    this.back = this.place.again(this.signal)
    // Who needs the place hears of it in `ready`.
    this.back.catch(() => undefined)
  }
  /** Resolves when the turn has its place; rejects when it was stopped, or `halt` ends the wait. */
  ready(halt: AbortSignal): Promise<void> {
    return new Promise((resolve, reject) => {
      const over = () => reject(halt.reason as Error)
      if (halt.aborted) return over()
      halt.addEventListener('abort', over, { once: true })
      void this.back.then(resolve, reject).finally(() => halt.removeEventListener('abort', over))
    })
  }
}

/**
 * Tells a turn when all its helpers that aren't finished wait for the person: only then its working time stands still, and it
 * gives its place back.
 */
export class AllWaiting {
  private readonly left: Set<string>
  private readonly asking = new Set<string>()
  private readonly kept = new Set<string>()
  private told = false
  private readonly tell: (on: boolean) => void
  constructor(helpers: Iterable<string>, tell: (on: boolean) => void) {
    this.left = new Set(helpers)
    this.tell = tell
  }
  waits(helper: string, on: boolean): void {
    if (on && this.left.has(helper)) this.asking.add(helper)
    else this.asking.delete(helper)
    this.look()
  }
  /** They may not start yet, because so many of this call are at work already. So only those count, until one has finished. */
  held(helpers: Iterable<string>): void {
    for (const helper of helpers) if (this.left.has(helper)) this.kept.add(helper)
    this.look()
  }
  finished(helper: string): void {
    this.left.delete(helper)
    this.asking.delete(helper)
    // One of them may start now. The place isn't given away for the moment between.
    this.kept.clear()
    this.look()
  }
  private look(): void {
    const all = this.asking.size > 0 && this.asking.size + this.kept.size === this.left.size
    if (all === this.told) return
    this.told = all
    this.tell(all)
  }
}
