import { z } from 'zod'
import { SendKeySchema } from './phone-app.ts'
import { TaskWhenSchema } from './task-start.ts'
import { AgentIdSchema } from './types.ts'

// What the app may do with a task that is there (decisions 230 and 234). The promise of `phone-app.ts` holds here too.

/** Of `POST /tasks/:taskId/act`. `give` is an edit. A change has a route of its own too, from before there were keys. */
export const APP_TASK_ACTIONS = [
  ...(['start', 'start_now', 'stop', 'unblock', 'complete', 'leave', 'answer'] as const),
  ...(['request_changes', 'reopen', 'restart', 'archive'] as const),
  // Adds words to it, whatever it does at the moment; and: its result was seen, so it isn't new any more.
  ...(['comment', 'opened'] as const),
] as const
export type AppTaskAction = (typeof APP_TASK_ACTIONS)[number]

/** The task's `changedAt` as the phone showed it: of one that moved on since nothing is changed (409). */
const seen = z.iso.datetime()
export const AppActRequestSchema = z
  .object({
    /** The same again does nothing and answers the same. */
    key: SendKeySchema,
    action: z.enum(APP_TASK_ACTIONS),
    seen,
    text: z
      .string()
      .trim()
      .min(1)
      .max(2000)
      .refine((value) => !value.includes('\0'))
      .optional(),
  })
  .strict()
  .refine(
    ({ action, text }) =>
      ['answer', 'comment', 'request_changes'].includes(action) === (text !== undefined),
    'Words go with an answer, a comment and a change, and with nothing else.',
  )
export type AppActRequest = z.infer<typeof AppActRequestSchema>

/** Of `POST /tasks/:taskId/edit`: everything in it is changed at once, or nothing is. */
export const AppEditRequestSchema = z
  .object({
    key: SendKeySchema,
    seen,
    agentId: AgentIdSchema.max(64).optional(),
    when: TaskWhenSchema.optional(),
    check: z.boolean().optional(),
  })
  .strict()
  .refine(
    ({ agentId, when, check }) => [agentId, when, check].some((one) => one !== undefined),
    'Change at least one thing.',
  )
export type AppEditRequest = z.infer<typeof AppEditRequestSchema>
