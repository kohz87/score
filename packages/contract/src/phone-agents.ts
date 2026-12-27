import { z } from 'zod'
import { ModelChoiceSchema } from './model-providers.ts'
import { PhoneSignatureSchema } from './phone-tasks.ts'
import { AgentIdSchema } from './types.ts'

// Settings › Agents in the app (decision 235): pause, resume and another model, and nothing else. The promise of `phone-app.ts`
// holds here too.

const at = z.iso.datetime()

export const AppAgentSettingsSchema = z.object({
  id: AgentIdSchema,
  name: z.string(),
  role: z.string(),
  color: z.string(),
  shape: z.string(),
  /** Paused by itself. While everyone is paused, `everyonePausedAt` says so and this stays as it was. */
  pausedAt: at.nullable(),
  /** "Claude Sonnet 5.6", or "Claude Code, its own model". */
  runsOn: z.string(),
  /** Only of Score's own agents, whose model a phone may change. */
  model: ModelChoiceSchema.nullable(),
  /** When its settings last changed; what a change of the model names as seen. */
  changedAt: at.nullable(),
})
export type AppAgentSettings = z.infer<typeof AppAgentSettingsSchema>
export const AppAgentsSettingsSchema = z.object({
  /** "Pause all" counts for everyone, for apps, and for agents that are made later. */
  everyonePausedAt: at.nullable(),
  items: z.array(AppAgentSettingsSchema),
})
export type AppAgentsSettings = z.infer<typeof AppAgentsSettingsSchema>

/** What an act answers: how it is now, and the tasks on the board that didn't follow. */
export const AppAgentsActedSchema = z.object({
  agents: AppAgentsSettingsSchema,
  /** Pause: tasks that couldn't be held. Resume: those that couldn't be let go. */
  left: z.array(
    z.object({
      agentId: AgentIdSchema.nullable(),
      name: z.string(),
      tasks: z.int().nonnegative(),
    }),
  ),
})
export type AppAgentsActed = z.infer<typeof AppAgentsActedSchema>

export const APP_MODELS_MOST = 300
export const AppAgentModelsSchema = z.object({
  now: ModelChoiceSchema,
  changedAt: at,
  items: z
    .array(
      ModelChoiceSchema.extend({
        label: z.string(),
        /** The name of its connection. */
        connection: z.string(),
        /** Null: Score doesn't know how much it takes at once. */
        contextTokens: z.int().positive().nullable(),
        /** `unknown`: what it costs will be "not known" in Reports. */
        price: z.enum(['known', 'unknown', 'free']),
        /** It is one of its models for when the first fails, so it can't be the first as well. */
        fallback: z.boolean(),
      }),
    )
    .max(APP_MODELS_MOST),
  /** How many more there are on the web. */
  more: z.int().nonnegative(),
  /** Connections whose list didn't come. */
  unread: z.array(z.string()),
})
export type AppAgentModels = z.infer<typeof AppAgentModelsSchema>

/** `seen`: the `pausedAt` that the phone showed. Of one that moved on nothing is done (409). */
export const AppPauseRequestSchema = z.object({ seen: at.nullable() }).strict()
export type AppPauseRequest = z.infer<typeof AppPauseRequestSchema>
export const AppResumeRequestSchema = z
  .object({ seen: at, signature: PhoneSignatureSchema })
  .strict()
export type AppResumeRequest = z.infer<typeof AppResumeRequestSchema>
export const AppModelRequestSchema = z
  .object({
    /** `now` and `changedAt` as the list of models gave them. */
    from: ModelChoiceSchema,
    seen: at,
    to: ModelChoiceSchema,
    signature: PhoneSignatureSchema,
  })
  .strict()
export type AppModelRequest = z.infer<typeof AppModelRequestSchema>
