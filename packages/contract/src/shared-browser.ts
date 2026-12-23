import { z } from 'zod'
import { AsOfSeqSchema } from './http.ts'
import { KeyReaderSchema } from './model-providers.ts'
import { WatchFrameSchema } from './types.ts'

// The shared browser: one browser with the person's own sign-ins, that agents may use when a person allows it (contract
// section 27). Its picture and its take-over have the shapes of an agent's screen (`watch.ts`).

const Password = z.string().min(1).max(1024)

export const SharedBrowserSettingsSchema = z.object({
  on: z.boolean(),
  /** What is weaker about it, and what to do about that, as sentences for the person. */
  note: z.string().min(1),
  /** The agents whose programs run as the person's own account, and so could read what it keeps. */
  readers: z.array(KeyReaderSchema),
})
export type SharedBrowserSettings = z.infer<typeof SharedBrowserSettingsSchema>

/** The security password is needed to turn it on. */
export const PutSharedBrowserRequestSchema = z
  .strictObject({ on: z.boolean(), password: Password.optional() })
  .refine(({ on, password }) => !on || password !== undefined, {
    message: 'The shared browser needs the security password to be turned on.',
    path: ['password'],
  })
export type PutSharedBrowserRequest = z.infer<typeof PutSharedBrowserRequestSchema>

/** "Forget this browser": it goes off, and everything it kept is deleted. */
export const ForgetSharedBrowserRequestSchema = z.strictObject({ password: Password })
export type ForgetSharedBrowserRequest = z.infer<typeof ForgetSharedBrowserRequestSchema>

/** What agents did in it last, the oldest first, whichever agent it was. */
export const SharedBrowserStepsSchema = z.object({
  asOfSeq: AsOfSeqSchema,
  items: z.array(WatchFrameSchema),
})
export type SharedBrowserSteps = z.infer<typeof SharedBrowserStepsSchema>
