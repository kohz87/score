import { z } from 'zod'

/** A page that an answer of `web_search` rests on (RT.R3-13). `age`: how old the provider says it is, in its own words. */
export const WebSourceSchema = z.object({
  url: z
    .string()
    .max(2048)
    .regex(/^https?:\/\//),
  title: z.string().min(1).max(200),
  age: z.string().max(60).nullable(),
})
export type WebSource = z.infer<typeof WebSourceSchema>
export const WEB_SOURCES_MAX = 12
