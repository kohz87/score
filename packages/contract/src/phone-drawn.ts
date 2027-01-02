import { z } from 'zod'

// The pictures, drawings and pages that a reply names, for the app (decision 284, docs/APP-API.md): where each stands in the
// text, and a number to ask for it. An older app shows the text as it is.

/** Only this many of one message. */
export const APP_DRAWN_MAX = 50
/** What a phone gets of a picture; a drawing and a page have `DRAWN_MAX_BYTES`. */
export const APP_DRAWN_PICTURE_MAX = 10 * 1024 * 1024

export const AppDrawnSchema = z.object({
  /** Its number in the message, for `GET …/drawn/:n`. */
  n: z.int().nonnegative(),
  /** Its place in this `text`, in UTF-16 units. */
  from: z.int().nonnegative(),
  to: z.int().positive(),
  words: z.string(),
  kind: z.enum(['picture', 'drawing', 'page']),
  /** Why it can't be shown, when that is known already; then it isn't asked for. */
  why: z.string().optional(),
})
export type AppDrawn = z.infer<typeof AppDrawnSchema>
/** Of a part `text`. Not there: it names none, or the reply is still being written. */
export const APP_DRAWN_FIELD = { drawn: z.array(AppDrawnSchema).max(APP_DRAWN_MAX).optional() }
