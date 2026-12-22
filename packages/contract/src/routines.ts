import { z } from 'zod'

/** Who keeps a task or a repeating job (RT.R5): Score in its own tables, or Hermes. Absent means Hermes. */
export const WorkKeeperSchema = z.enum(['score', 'hermes'])
export type WorkKeeper = z.infer<typeof WorkKeeperSchema>

/** What became of one time a repeating job of Score was due, or was run by hand. */
export const RepeatingFireSchema = z.object({
  at: z.iso.datetime(),
  /** `waiting`: in its chat's "Next up". `missed`: Score was off; it is never run late by itself. */
  outcome: z.enum(['started', 'waiting', 'missed', 'skipped', 'failed']),
  /** Plain words, ready to show: why it didn't run, or how many times were missed. */
  reason: z.string().nullable(),
  jobId: z.string().min(1).nullable(),
})
export type RepeatingFire = z.infer<typeof RepeatingFireSchema>

// An agent's repeating jobs (Score's own and Hermes cron), as the agent page and the routes show them.
export const RoutineSummarySchema = z.object({
  id: z.string().min(1),
  title: z.string(),
  schedule: z.string(),
  description: z.string(),
  lastRunAt: z.iso.datetime().nullable(),
  enabled: z.boolean(),
  /** Decision 182: the model the job is pinned to; null (or absent) follows the agent's model when it runs. */
  model: z.string().nullish(),
  /** Decision 183: Hermes's next fire time and the pinned model's provider, when it says. */
  nextRunAt: z.iso.datetime().nullish(),
  /** False when `description` isn't the whole prompt (cut, or redacted): it can't be edited from Score then. */
  descriptionComplete: z.boolean().nullish(),
  provider: z.string().nullish(),
  // RT.R5, all optional: an older server doesn't send them, and Hermes' jobs have only `by`.
  by: WorkKeeperSchema.optional(),
  /** The newest time it was due or run by hand; null before the first. */
  lastFire: RepeatingFireSchema.nullish(),
  /** Why Score turned the job off itself; null when it is on, or when a person turned it off. */
  pausedReason: z.string().nullish(),
  /** The zone `schedule` is read in. */
  timezone: z.string().nullish(),
  /** What one run may spend; null: no cap, which only a person sets. */
  spendCapUsd: z.number().positive().nullish(),
})
export type RoutineSummary = z.infer<typeof RoutineSummarySchema>
