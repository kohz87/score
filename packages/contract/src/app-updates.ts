import { z } from 'zod'
import { AppNewestSchema } from './phone-shared.ts'

// New versions of the phone app from GitHub (decision 282; contract section 33).

/**
 * How far this Score is, as the phone app counts it. An app says inside its signed file which level it needs (`score.needs` in
 * apps/android/gradle.properties), and Score offers it to no phone before it is that far itself. Raise both by one in the change
 * that gives Score something the app can't do without; not for what the app only shows when it is there.
 */
export const APP_LEVEL = 1

const AppVersionSchema = AppNewestSchema.pick({ version: true, build: true })
export const AppUpdatesSchema = z.object({
  /** The person's switch. */
  on: z.boolean(),
  /** False: this Score has no key to check an app with, so it never asks GitHub, whatever `on` says. */
  setUp: z.boolean(),
  /** When GitHub last answered; null: never. */
  checkedAt: z.iso.datetime().nullable(),
  /** Fetched, checked, and offered to the phones whose app has the same signature. */
  ready: AppVersionSchema.nullable(),
  /** Fetched and checked, and newer than `ready`; it needs a newer Score. */
  held: AppVersionSchema.nullable(),
  /** Why the last look brought nothing, in a sentence; null: it went well. */
  lastProblem: z.string().nullable(),
})
export type AppUpdates = z.infer<typeof AppUpdatesSchema>
export const PutAppUpdatesRequestSchema = z.strictObject({ on: z.boolean() })
