import { z } from 'zod'

// Webhook triggers, job sources and report-back (PLAN 11.1d; docs/briefs/11.1d-sources.md, docs/briefs/11.0-bold.md §7).
// An outside app calls `POST /hooks/<triggerId>` with a Standard Webhooks signature; a call starts a job in a team
// room, or in one agent's own chat (RT.U3-16). Score holds only its own signing secret, never an app's credential: report-back is a constrained lead turn
// that calls a tool of the lead's Hermes profile, confirmed by the bridge's record of that call.

export const TRIGGER_LIMITS = {
  bodyBytes: 256 * 1024,
  callsPerMinute: 60,
  /** RT.U3-16: how often an app may ask how its work is doing (`GET /hooks/:triggerId/work/:id`), counted apart from calls. */
  asksPerMinute: 60,
  /** Standard Webhooks timestamp tolerance. */
  toleranceSeconds: 300,
  /** How long a `webhook-id` is remembered (idempotency). */
  idempotencyHours: 24,
  templateChars: 4000,
  /** A trigger's job starts with this spend cap (the person can raise it on the job), so a caller can't spend freely. */
  jobSpendCapUsd: 5,
  /** Open jobs (not done, closed or deleted) one trigger may have; past it calls answer 429 until some finish. */
  openJobs: 10,
  /** Jobs one trigger may start in 24 hours; past it calls answer 429. */
  jobsPerDay: 100,
} as const

/** A JSON path into the payload: dot-separated keys and array indexes (`ticket.title`, `items.0.id`). */
const JsonPathSchema = z
  .string()
  .min(1)
  .max(200)
  .regex(
    /^[A-Za-z0-9_-]+(\.[A-Za-z0-9_-]+)*$/,
    'A path is keys separated by dots, like ticket.title',
  )

export const TriggerMappingSchema = z
  .object({
    /** Required: what the job is about in the app (shown on the job tab: "TCK-142"). */
    ref: JsonPathSchema,
    title: JsonPathSchema.optional(),
    link: JsonPathSchema.optional(),
    details: JsonPathSchema.optional(),
  })
  .strict()
export type TriggerMapping = z.infer<typeof TriggerMappingSchema>

export const ReportBackSchema = z.discriminatedUnion('mode', [
  z.object({ mode: z.literal('off') }).strict(),
  z
    .object({
      /** Every job of this trigger reports back by calling `tool` with `args` (a JSON template with {{holes}}). */
      mode: z.literal('fixed'),
      tool: z.string().min(1).max(200),
      args: z.string().min(2).max(4000),
    })
    .strict(),
  z
    .object({
      /** As `fixed`, but the person confirms the first report-back of the trigger. */
      mode: z.literal('lead_decides'),
      tool: z.string().min(1).max(200),
      args: z.string().min(2).max(4000),
    })
    .strict(),
])
export type ReportBack = z.infer<typeof ReportBackSchema>

export const TriggerSchema = z.object({
  id: z.string().min(1),
  name: z.string(),
  app: z.string(),
  mapping: TriggerMappingSchema,
  template: z.string(),
  reportBack: ReportBackSchema,
  /** Where an app sends calls: `<public origin>/hooks/<id>`; null when Score is reachable only on this machine. */
  url: z.string().nullable(),
  /** The last call's payload, redacted (the sample the mapping is built from). */
  sample: z.unknown().nullable(),
  lastCalledAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
  /** 3.6.0: the team room its jobs start in; null = the first (everyone) team room, or `agentId` gets them. */
  teamRoomId: z.string().min(1).nullable().default(null),
  /** RT.U3-16: the one agent that gets the calls, each as a job of its own in that agent's chat; null = a team does. */
  agentId: z.string().min(1).nullable().default(null),
  /** Why calls are refused now, in plain words: its team or agent is gone. Such a call never goes to someone else. */
  problem: z.string().optional(),
  /**
   * 3.39.0 (decision 187): close the job when the lead has answered — the first turn that leaves the job waiting on
   * the person with nothing open (no hand-off, question or report-back) closes it, so the team's next call starts.
   */
  closeWhenAnswered: z.boolean().default(false),
  /** Set when the report-back tool doesn't look like a reporting tool ("may change things, not just report"). */
  warning: z.string().optional(),
})
export type Trigger = z.infer<typeof TriggerSchema>

const TriggerFieldsSchema = z
  .object({
    name: z.string().trim().min(1).max(100),
    app: z.string().trim().min(1).max(100),
    mapping: TriggerMappingSchema,
    template: z.string().min(1).max(TRIGGER_LIMITS.templateChars),
    reportBack: ReportBackSchema,
    /** At most one of the two holds an id. In a change, naming one clears the other. */
    teamRoomId: z.string().min(1).nullable().optional(),
    agentId: z.string().min(1).nullable().optional(),
    closeWhenAnswered: z.boolean().optional(),
  })
  .strict()
const oneTarget = (value: { teamRoomId?: string | null; agentId?: string | null }) =>
  !(value.teamRoomId && value.agentId)
const ONE_TARGET = 'Choose one agent or one team, not both.'
export const TriggerCreateRequestSchema = TriggerFieldsSchema.refine(oneTarget, ONE_TARGET)
export const TriggerUpdateRequestSchema = TriggerFieldsSchema.partial()
  .strict()
  .refine(oneTarget, ONE_TARGET)
/** `GET /hooks/:triggerId/work/:id`: how the work of one call is doing, and nothing about what it says. */
export const TriggerWorkStateSchema = z.object({
  /** `waiting`: for the person. `ended`: done, closed or skipped. */
  state: z.enum(['queued', 'working', 'waiting', 'ended']),
})
export type TriggerWorkState = z.infer<typeof TriggerWorkStateSchema>
/** The signing secret, shown in full on creation and on rotation, and again only to a paired browser. */
export const TriggerSecretSchema = z.object({
  secret: z.string().regex(/^whsec_[A-Za-z0-9+/]+=*$/),
})
export const TriggerCreatedSchema = z.object({ trigger: TriggerSchema, secret: z.string() })
export const TriggersResponseSchema = z.object({ items: z.array(TriggerSchema) })

/** What started a job by itself. Only `trigger` brings in text of strangers (the memory rule of RT.R4-5 reads this). */
export const JobSourceKindSchema = z.enum(['trigger', 'schedule', 'task'])
export type JobSourceKind = z.infer<typeof JobSourceKindSchema>

/** `Job.source`: where a job came from, for the "Started by" card and the tab's reference. */
export const JobSourceSchema = z.object({
  /** RT.R5; absent means trigger, as in every job stored before it. */
  kind: JobSourceKindSchema.optional(),
  app: z.string(),
  ref: z.string(),
  title: z.string().nullable(),
  link: z.string().nullable(),
  /** The id of whatever started the job: a trigger, a repeating job (`rj_…`) or a task (`st_…`). */
  triggerId: z.string().min(1),
  /** Mapped fields the call didn't have ("ticket.title"): the job still started. */
  missing: z.array(z.string()),
})
export type JobSource = z.infer<typeof JobSourceSchema>

/** `Job.reportBack`: the report-back of a job started by a trigger. */
export const JobReportBackSchema = z.object({
  state: z.enum(['waiting', 'needs_ok', 'sending', 'confirmed', 'not_confirmed', 'off']),
  tool: z.string().nullable(),
  at: z.iso.datetime().nullable(),
})
export type JobReportBack = z.infer<typeof JobReportBackSchema>

/**
 * 3.28.0 (decision 164): a trigger call waiting in its team room's queue (Next up) while the room's one job runs. It
 * starts, oldest first, when that job ends; Skip drops it.
 */
export const QueueItemSchema = z.object({
  id: z.string().min(1),
  roomId: z.string().min(1),
  title: z.string(),
  source: z.object({
    app: z.string(),
    ref: z.string(),
    title: z.string().nullable(),
    triggerId: z.string().min(1),
  }),
  createdAt: z.iso.datetime(),
})
export type QueueItem = z.infer<typeof QueueItemSchema>
export const RoomQueueResponseSchema = z.object({
  asOfSeq: z.int().min(0),
  items: z.array(QueueItemSchema),
  /** RT.U3-18: the ids of the open approvals and questions that keep them waiting. */
  heldBy: z.array(z.string()).default([]),
})
export type RoomQueueResponse = z.infer<typeof RoomQueueResponseSchema>

/** `409 job_running` details: the group chat's job that is running (3.28.0). */
export const JobRunningDetailsSchema = z.object({ jobId: z.string().min(1), title: z.string() })
export type JobRunningDetails = z.infer<typeof JobRunningDetailsSchema>
