import { z } from 'zod'

// When a task starts (decision 229): now, not before a time, after other tasks, or when the person starts it.

/** So many tasks one task can wait for. */
export const MOST_TASKS_BEFORE = 20
/** How far ahead a time may lie. */
export const MOST_DAYS_AHEAD = 730
/** A time that Score couldn't keep still counts for so long; after that the person is asked. */
export const LATE_HOURS = 12

/** What the tasks it waits for must have come to: `done`, or `ended` whatever came out. */
export const TaskWaitRuleSchema = z.enum(['done', 'ended'])
export type TaskWaitRule = z.infer<typeof TaskWaitRuleSchema>

const ZoneSchema = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[A-Za-z_]+(?:\/[A-Za-z0-9_+-]+){0,2}$/)

/** A task Score keeps that hasn't begun: what it waits for (`TaskSummary.start`). */
export const TaskStartSchema = z.object({
  /** Somebody started it, so it goes by itself once nothing holds it. */
  wanted: z.boolean(),
  /** Not before this time. */
  at: z.iso.datetime().nullable(),
  /** The zone the time was chosen in. */
  timezone: z.string().nullable(),
  /** Who set the time or the tasks: `you`, or an agent's id. */
  by: z.string().nullable(),
  rule: TaskWaitRuleSchema,
  /**
   * The tasks it still waits for. `idle`: nobody has started that one. `look`: it waits to be looked at. `stuck`: it is blocked
   * and doesn't go on without the person.
   */
  after: z.array(
    z.object({
      id: z.string(),
      key: z.string(),
      state: z.enum(['open', 'idle', 'look', 'stuck']),
    }),
  ),
  /** It was due then, Score couldn't start it, and the person is asked. */
  late: z.iso.datetime().nullable(),
})
export type TaskStart = z.infer<typeof TaskStartSchema>

/** What a person chooses, in `POST /api/tasks` and `PATCH /api/tasks/:taskId`. */
export const TaskWhenSchema = z
  .discriminatedUnion('kind', [
    z.object({ kind: z.literal('now') }).strict(),
    z.object({ kind: z.literal('myself') }).strict(),
    z
      .object({
        kind: z.literal('wait'),
        at: z.iso.datetime().optional(),
        timezone: ZoneSchema.optional(),
        after: z
          .array(z.string().min(1).max(256))
          .max(MOST_TASKS_BEFORE)
          .refine((ids) => new Set(ids).size === ids.length, 'Name each task once.')
          .optional(),
        rule: TaskWaitRuleSchema.optional(),
      })
      .strict(),
  ])
  .refine(
    (when) => when.kind !== 'wait' || when.at !== undefined || Boolean(when.after?.length),
    'Choose a time, or a task it waits for.',
  )
export type TaskWhen = z.infer<typeof TaskWhenSchema>
