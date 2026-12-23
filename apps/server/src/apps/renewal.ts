import type { AppPatch, AppRefresh, AppRefreshRequest, AppRefreshResponse } from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import type { DomainEventDraft } from '../hub/ingest.ts'

/** What a refresh has to know of an app. */
export interface RenewedApp {
  id: string
  name: string
  roomId: string | null
  madeBy: string | null
  /** As it was chosen, also when its job or schedule is gone by now. */
  refresh: AppRefresh
}

/**
 * What keeps an app's data fresh (`refresh.ts`). All but `dispatch` is called inside a transaction of the caller. Without it
 * nothing renews an app.
 */
export interface Renewal {
  /** Makes, changes or ends the job; gives what stands in the app from now on. */
  choose(
    sqlite: DatabaseSync,
    app: RenewedApp,
    wish: NonNullable<AppPatch['refresh']>,
    now: string,
  ): { refresh: AppRefresh; drafts: DomainEventDraft[] }
  /** The app has another name now: its job's texts follow, but for what a person wrote. */
  renamed(sqlite: DatabaseSync, app: RenewedApp, before: string, now: string): DomainEventDraft[]
  /** The app was deleted, or brought back. */
  deleted(sqlite: DatabaseSync, app: RenewedApp, deleted: boolean, now: string): DomainEventDraft[]
  /** A sentence when nothing renews the app though it should, or the last refresh went wrong. */
  problem(sqlite: DatabaseSync, appId: string): string | null
  /** A person opened the app, or pressed the button. */
  start(
    sqlite: DatabaseSync,
    app: RenewedApp,
    why: AppRefreshRequest['why'],
    now: string,
  ): { answer: AppRefreshResponse; drafts: DomainEventDraft[] }
  /** After the commit: starts the turn that `start` reserved. */
  dispatch(): void
}
