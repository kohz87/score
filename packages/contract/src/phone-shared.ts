import { z } from 'zod'

// What the person passes on from another app with "Share to Score", and which app Score has ready for the phone (docs/APP-API.md).

const SHARED_MAX = 16_384
const inBytes = (text: string) => new TextEncoder().encode(text).length <= SHARED_MAX
const words = z
  .string()
  .max(SHARED_MAX)
  .refine((text) => inBytes(text) && !text.includes('\0'))

/** With a message: words of another app; empty when only its files come from there. They are never read for names or commands. */
export const AppSharedSchema = z.object({ text: words }).strict()
export type AppShared = z.infer<typeof AppSharedSchema>
/** With a new task. */
export const AppSharedWordsSchema = words.refine((text) => text.trim() !== '')

/** The app that Score has ready, as `GET /update` sends it. The phone checks all of this, and who signed it, before a person opens it. */
export const AppNewestSchema = z.object({
  /** `versionCode`; compare it with the app's own `x-score-app`. */
  build: z.int().positive().max(999_999_999),
  version: z.string().regex(/^\d{1,4}(?:\.\d{1,4}){1,3}$/),
  size: z.int().positive(),
  /** Hex, of the whole file. */
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
})
export type AppNewest = z.infer<typeof AppNewestSchema>
