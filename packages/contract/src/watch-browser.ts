import { z } from 'zod'

/** The page of a recorded browser step. */
export const WatchBrowserSchema = z.object({
  url: z.string(),
  title: z.string().nullable(),
  imageUrl: z.string().nullable(),
  /** RT.R6-9: a step in the shared browser, not on the agent's own screen. */
  shared: z.literal(true).optional(),
})
