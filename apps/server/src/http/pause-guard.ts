import type { DatabaseSync } from 'node:sqlite'

/** What somebody other than the page adds to a pause or its end, inside the transaction that writes it (decision 235). */
export interface PauseGuard {
  /** Throws when it isn't as it was seen, or when who asked may not any more. Also asked before anything is begun. */
  still(this: void, sqlite: DatabaseSync): void
  /** It is written: what belongs beside it. */
  done(this: void, sqlite: DatabaseSync, now: string): void
}
