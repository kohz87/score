import { z } from 'zod'

/**
 * `GET /api/rooms/:roomId/messages/:messageId/steps/:step` (RT.U1-13): the result of one step, for a `tool` part with
 * `more` (its value is `:step`). Up to 16 KB, keys taken out, with a line where its middle was left out.
 */
export const StepResultSchema = z.object({ text: z.string() })
export type StepResult = z.infer<typeof StepResultSchema>
