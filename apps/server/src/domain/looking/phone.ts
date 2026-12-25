import type { DatabaseSync } from 'node:sqlite'

/** The person's phone, for the brief alone. `app-telegram.ts` gives it: nothing here knows the bot (U5-2e). */
export interface BriefPhone {
  linked(this: void, sqlite: DatabaseSync): boolean
  /** In the caller's write. What has the same `origin` is told once. */
  send(this: void, sqlite: DatabaseSync, origin: string, text: string, now: string): void
}
