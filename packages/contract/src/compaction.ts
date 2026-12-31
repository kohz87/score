import { z } from 'zod'
import { AgentIdSchema } from './types.ts'

/** How long the bridge has to answer a compact command: summarising is a model call (contract §11). */
export const COMPACT_COMMAND_TTL_MS = 180_000
/** Recent exchanges Hermes keeps word for word when the person does not choose (`/compress here N` default). */
export const COMPACT_KEEP_RECENT_DEFAULT = 2

/** Most characters of what the person asks a summary to keep. */
export const COMPACT_KEEP_CHARS = 300
export const CompactRequestSchema = z
  .object({
    keepRecent: z.int().min(1).max(20).optional(),
    /** Claude Code only: what the summary must keep, in the person's words. */
    keep: z.string().trim().max(COMPACT_KEEP_CHARS).optional(),
  })
  .strict()
export type CompactRequest = z.infer<typeof CompactRequestSchema>

export const CompactAcceptedSchema = z.object({ commandId: z.string().min(1).max(128) })
export type CompactAccepted = z.infer<typeof CompactAcceptedSchema>

/** Hermes's own rough size estimate of a session's request: its message count and tokens. */
export const SessionSizeSchema = z.object({
  messages: z.int().nonnegative(),
  tokens: z.int().nonnegative(),
})
export type SessionSize = z.infer<typeof SessionSizeSchema>

export const CompactFailureReasonSchema = z.enum([
  'bridge_unavailable', // no Score bridge in that agent's running gateway
  'no_answer', // the bridge did not answer in time (the compaction may or may not have happened)
  'session_busy', // Hermes holds its compression lock for the session, or it is being used (Score agents too)
  'lock_held',
  'no_session', // the agent's engine has no readable session for this room and agent
  'compact_failed', // the agent's engine refused or failed
])
export type CompactFailureReason = z.infer<typeof CompactFailureReasonSchema>

const ChatPercentSchema = z.int().nonnegative().nullable()
/**
 * Where the chat of a Claude Code agent was shortened: the program summed up the older part and goes on with that, and the
 * chat stays as it is. Kept beside the messages, never in one. Percent of the size up to which the program lets a chat grow.
 */
export const ChatShorteningSchema = z.object({
  ...{ id: z.string().min(1).max(128), agentId: AgentIdSchema, at: z.iso.datetime() },
  jobId: z.string().min(1),
  /** It was in the room where a goal of this chat is worked on; `jobId` is still this chat's. */
  inGoal: z.boolean(),
  /** The person asked for it; else the program did it by itself. */
  byYou: z.boolean(),
  before: ChatPercentSchema,
  /** Null until the agent's next message tells it. */
  after: ChatPercentSchema,
  /** `GET /api/shortenings/:id` has what it kept. */
  hasSummary: z.boolean(),
  /** The reply in the middle of which it happened, and after how many characters of its text; null: between two messages. */
  messageId: z.string().nullable(),
  textAt: z.int().nonnegative().nullable(),
})
export type ChatShortening = z.infer<typeof ChatShorteningSchema>
/** `GET /api/rooms/:roomId/shortenings`. */
export const ChatShorteningsSchema = z.object({
  asOfSeq: z.int().nonnegative(),
  /** Several agents are in the room, and each has a chat of its own: a line says whose it was. */
  several: z.boolean(),
  items: z.array(ChatShorteningSchema),
})
export type ChatShortenings = z.infer<typeof ChatShorteningsSchema>
export const ShorteningSummarySchema = z.object({ summary: z.string() })
export type ShorteningSummary = z.infer<typeof ShorteningSummarySchema>

/**
 * Stream event `session.compacted`: the answer to a compact request. With a `commandId` that begins with `shortened:` it says that
 * a Claude Code agent's chat was shortened, or that more is known of that: read the chat's shortenings again.
 */
export const SessionCompactedSchema = z.object({
  commandId: z.string().min(1).max(128),
  agentId: AgentIdSchema,
  sessionId: z.string().min(1).max(256),
  roomId: z.string().min(1).nullable(),
  status: z.enum(['compacted', 'nothing', 'failed']),
  reason: CompactFailureReasonSchema.nullable(),
  keepRecent: z.int().positive().nullable(),
  before: SessionSizeSchema.nullable(),
  after: SessionSizeSchema.nullable(),
  /** PLAN 8.2: the Knowledge note the summary was saved as; null when none was written (off, no summary, or the vault refused). */
  memoryNote: z.string().nullable().default(null),
  /** RT.R3-10: no note was saved because the conversation holds text of strangers (mail, events). */
  memoryHeld: z.boolean().optional(),
  /** RT.U2-13: the conversation holds words of a web page, so the summary waits for the person as a suggestion. */
  memorySuggested: z.boolean().optional(),
  /** Claude Code: what it came to. */
  shortening: ChatShorteningSchema.optional(),
  /** Failed: the program's own words, or Score's sentence when Score didn't start it. */
  said: z.string().max(1024).optional(),
  why: z.string().max(1024).optional(),
  /** Failed because the person stopped it. */
  stopped: z.literal(true).optional(),
})
export type SessionCompacted = z.infer<typeof SessionCompactedSchema>

export const ContextPartKindSchema = z.enum([
  'system_prompt',
  'tool_definitions',
  'rules',
  'skills',
  'mcp',
  'subagent_definitions',
  'memory',
  'conversation',
])
export type ContextPartKind = z.infer<typeof ContextPartKindSchema>
export const ContextPartSchema = z.object({
  kind: ContextPartKindSchema,
  label: z.string().min(1).max(60),
  tokens: z.int().nonnegative(),
})
export type ContextPart = z.infer<typeof ContextPartSchema>
export const ReadingSourceSchema = z.enum([
  'provider_usage',
  'provider_usage_plus_estimate',
  'local_estimate',
])
export type ReadingSource = z.infer<typeof ReadingSourceSchema>

/**
 * The plugin's answer to a `context_breakdown` query (contract §11). For a Score agent the server reads it itself:
 * `provider_usage_plus_estimate` when the last call reported its usage, else `local_estimate`.
 */
export const SessionContextReadingSchema = z.object({
  window: z.int().nonnegative(),
  used: z.int().nonnegative(),
  model: z.string().max(200),
  source: ReadingSourceSchema,
  autoCompactAt: z.int().positive().nullable(),
  parts: z.array(ContextPartSchema).max(16),
})
export type SessionContextReading = z.infer<typeof SessionContextReadingSchema>

/** `GET /api/agents/:agentId/sessions/:sessionId/context`: the context meter's data. */
export const SessionContextSchema = z.object({
  window: z.int().positive().nullable(),
  used: z.int().nonnegative().nullable(),
  measuredAt: z.iso.datetime().nullable(),
  model: z.string().nullable(),
  source: ReadingSourceSchema.nullable(),
  /** Null = Hermes's breakdown is not available (the totals are Score's own). */
  parts: z.array(ContextPartSchema).nullable(),
  autoCompactAt: z.int().positive().nullable(),
  /** Compactions of this session Score has seen answered. */
  compactions: z.int().nonnegative(),
  /**
   * `compacting`: an answer to a compact request of this session still comes, or a coding agent sums up this chat. `working`, coding
   * agents only: the agent works now, in whichever chat. Its chat can be compacted when null.
   */
  now: z.enum(['working', 'compacting']).nullable().optional(),
})
export type SessionContext = z.infer<typeof SessionContextSchema>
export const SessionContextSnapshotSchema = SessionContextSchema.extend({
  asOfSeq: z.int().nonnegative(),
})
export type SessionContextSnapshot = z.infer<typeof SessionContextSnapshotSchema>

export const RoomDeleteRequestSchema = z.object({ confirm: z.string().min(1).max(200) }).strict()
export type RoomDeleteRequest = z.infer<typeof RoomDeleteRequestSchema>

/** What deleting a room removes, for the confirmation. Nothing is changed. */
export const RoomDeletePlanSchema = z.object({
  name: z.string(),
  messages: z.int().nonnegative(),
  files: z.int().nonnegative(),
  runs: z.int().nonnegative(),
  briefs: z.int().nonnegative(),
  /** Why it can't be deleted now; null when it can. */
  blocked: z.enum(['room_busy', 'orchestration_owned', 'direct', 'goal']).nullable(),
  /** With `goal`: where the goal that is at work stands (decision 257). */
  goal: z.object({ jobId: z.string(), messageId: z.string() }).nullable().optional(),
})
export type RoomDeletePlan = z.infer<typeof RoomDeletePlanSchema>

export const RoomDeletedSchema = z.object({ id: z.string().min(1) })
export type RoomDeleted = z.infer<typeof RoomDeletedSchema>
