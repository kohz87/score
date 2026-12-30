import { z } from 'zod'

// The program that operates a Linux desktop (decision 264; contract section 27): fetched only when a person presses for it.

export const LinuxDesktopDriverSchema = z.object({
  state: z.enum(['not_set_up', 'downloading', 'ready', 'failed']),
  /** A sentence for the person; only when it failed. */
  reason: z.string().nullable(),
  /** How much of `bytes` has come. */
  got: z.int().nonnegative(),
  bytes: z.int().positive(),
  version: z.string(),
  /** Where its source lies. */
  source: z.string(),
  licences: z.array(z.object({ name: z.string(), what: z.string() })),
})
export type LinuxDesktopDriver = z.infer<typeof LinuxDesktopDriverSchema>

/** It lets a program run on this computer, so it takes the security password. */
export const GetLinuxDesktopDriverRequestSchema = z.strictObject({
  password: z.string().min(1).max(1024),
})
export type GetLinuxDesktopDriverRequest = z.infer<typeof GetLinuxDesktopDriverRequestSchema>
