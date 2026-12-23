import type { AppPatch, AppRefresh } from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import type { DomainEventDraft } from '../hub/ingest.ts'

/** What a job for an app has to know of it. */
export interface RenewedApp {
  id: string
  name: string
  roomId: string | null
  madeBy: string | null
  refresh: AppRefresh
}

/**
 * What keeps an app's data fresh by a schedule: RT.U3-5 gives it. All is called inside the transaction that changes the app.
 * Without it an app is renewed never or by a person who opens it.
 */
export interface Renewal {
  /** Makes, changes or ends the job; gives what stands in the app from now on. */
  choose(
    sqlite: DatabaseSync,
    app: RenewedApp,
    wish: NonNullable<AppPatch['refresh']>,
    now: string,
  ): { refresh: AppRefresh; drafts: DomainEventDraft[] }
  /** The app was deleted, or brought back. */
  deleted(sqlite: DatabaseSync, app: RenewedApp, deleted: boolean, now: string): DomainEventDraft[]
  /** A sentence when the last refresh failed. */
  problem(sqlite: DatabaseSync, appId: string): string | null
}
