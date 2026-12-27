import { z } from 'zod'
import { SendKeySchema } from './phone-app.ts'
import { AgentIdSchema } from './types.ts'

// The screens of the agents in the app (decision 237): to look at, and to stop what is going on there. Nothing here takes a screen
// over or types into it. The promise of `phone-app.ts` holds here too: add fields, never take one away or change what it means.

const at = z.iso.datetime()
const id = z.string().min(1).max(256)
export const APP_STEPS_SHOWN = 30

/**
 * `live`: the agent works and its screen is on, and only then there is a picture. `person`: somebody has control, and nothing of it
 * is told. `web`: it works in the shared browser, where the person's own sign-ins are, so only its steps are here.
 */
export const AppScreenStateSchema = z.enum(['live', 'person', 'starting', 'off', 'web'])
export type AppScreenState = z.infer<typeof AppScreenStateSchema>
export const AppScreenRowSchema = z.object({
  agentId: AgentIdSchema,
  state: AppScreenStateSchema,
  /** What it works on. */
  what: z.string().nullable(),
  /** Its newest step. */
  step: z.string().nullable(),
  /** Its newest step in its browser; null: it was never used. */
  lastUsed: at.nullable(),
  /** The person stopped it a moment ago, and it has begun nothing since. */
  stopped: z.boolean(),
  /** Why there is no picture, in a sentence; null: there is one, or the screen is only off. */
  why: z.string().nullable(),
})
export type AppScreenRow = z.infer<typeof AppScreenRowSchema>
export const AppScreensSchema = z.object({
  /** The one with the newest step first. */
  live: z.array(AppScreenRowSchema),
  /** Not in use, the one that was used last first. */
  rest: z.array(AppScreenRowSchema),
})
export type AppScreens = z.infer<typeof AppScreensSchema>

/** A step as the page Screens says it. No output, no difference of a file, nothing that was typed. */
export const AppScreenStepSchema = z.object({
  at,
  words: z.string(),
  kind: z.enum(['browser', 'command', 'file']),
})
export const AppScreenDetailSchema = AppScreenRowSchema.extend({
  /** The one work that is shown, which Stop is for; null: none is going on, or nothing is told of it. */
  run: id.nullable(),
  title: z.string().nullable(),
  /** The number of the picture that is there now. Each new picture has a higher one. */
  seq: z.int().nonnegative().nullable(),
  width: z.int().positive().nullable(),
  height: z.int().positive().nullable(),
  /** Of this work, or of the last one; the oldest first. */
  steps: z.array(AppScreenStepSchema).max(APP_STEPS_SHOWN),
  /** Where it was asked for, when the phone can open that. */
  chat: z.object({ chatId: id, messageId: id }).nullable(),
  taskId: id.nullable(),
  /** Null: it can only be stopped on the web. `next`: what this agent goes on with afterwards; null: nothing waits. */
  stop: z.object({ next: z.string().nullable() }).nullable(),
})
export type AppScreenDetail = z.infer<typeof AppScreenDetailSchema>

export const AppPictureQuerySchema = z
  .object({
    /** `small`: half as wide and half as high. */
    size: z.enum(['small', 'full']),
    /** The `seq` that the phone has. The same one still: 204, without a body. */
    after: z
      .string()
      .regex(/^\d{1,15}$/)
      .transform(Number)
      .optional(),
  })
  .strict()
export const APP_PICTURE_MAX = 4 * 1024 * 1024

export const AppStopRequestSchema = z
  .object({
    key: SendKeySchema,
    /** The `run` that stood on the screen. No other work is ended, whatever has begun since. */
    run: id,
  })
  .strict()
/** `stopping`: Score asked for it and it hasn't ended yet. */
export const AppStoppedSchema = z.object({ state: z.enum(['stopped', 'stopping']) })
export type AppStopped = z.infer<typeof AppStoppedSchema>
