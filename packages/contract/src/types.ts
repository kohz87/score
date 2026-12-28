import { CostKindSchema, RuntimeSchema, storedEngine } from './run-kinds.ts'
import { SCORE_AGENT_APPROVAL_FIELDS } from './sandbox.ts'
import { z } from 'zod'
import { TASK_BADGES, TASK_NEED_FIELDS, TaskOpeningSchema } from './task-needs.ts'
import { ShapeSchema } from './agent-shapes.ts'
import { AgentStatusSchema } from './agent-status.ts'
import { CodeAboutPartSchema } from './code-about.ts'
import { RoutineSummarySchema, WorkKeeperSchema } from './routines.ts'
import { NoticeCodeSchema, NotInRoomSchema } from './not-in-room.ts'
import { WatchBrowserSchema } from './watch-browser.ts'
import { WEB_SOURCES_MAX, WebSourceSchema } from './web-sources.ts'
import { AutoSummarySchema, RoomImportSchema } from './conversations.ts'
import { TaskStartSchema } from './task-start.ts'

export const AgentIdSchema = z.string().min(1)
export type AgentId = z.infer<typeof AgentIdSchema>

export * from './agent-shapes.ts'

export const AgentStyleSchema = z.object({
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  shape: ShapeSchema,
})
export type AgentStyle = z.infer<typeof AgentStyleSchema>

/** What a client may set. Objects strip unknown keys, so an old `look` or `pack` (removed in 11.11) is ignored. */
export const AgentStylePatchSchema = z
  .object({ color: AgentStyleSchema.shape.color, shape: ShapeSchema })
  .partial()
export type AgentStylePatch = z.infer<typeof AgentStylePatchSchema>

export * from './agent-status.ts'

/** Which engine runs an agent's turns: a Hermes profile or a coding-agent CLI (PLAN 7.2). Absent = `hermes`. */
export * from './run-kinds.ts'

export const AgentSummarySchema = z.object({
  id: AgentIdSchema,
  name: z.string(),
  role: z.string(),
  style: AgentStyleSchema,
  status: AgentStatusSchema,
  activity: z.string().nullable(),
  model: z.object({ id: z.string().min(1), label: z.string() }).nullable(),
  served: z.boolean(),
  /** Who runs its new turns; null = a removed engine. The server always sets it; absent only in rows stored before RT.R1b. */
  engine: storedEngine.optional(),
  /** Absent = a Hermes profile. Coding agents (PLAN 7.2) carry their CLI here. */
  runtime: RuntimeSchema.optional(),
  /** Coding agents: one line for the agent card, e.g. "Claude Code · uses your Claude plan quota". */
  runtimeNote: z.string().optional(),
  lifecycle: z
    .object({
      state: z.enum(['setting_up', 'ready', 'deleting', 'needs_attention', 'removed']),
      incarnationId: z.uuid(),
      operationId: z.uuid().nullable(),
    })
    .optional(),
})
export type AgentSummary = z.infer<typeof AgentSummarySchema>

export const AgentDetailSchema = AgentSummarySchema.extend({
  /** The texts, notes and folder are left out: the browser that asked isn't paired. Absent = nothing is left out. */
  needsPairing: z.literal(true).optional(),
  tagline: z.string(),
  personality: z.object({ excerpt: z.string(), source: z.enum(['SOUL.md', 'profile']) }),
  reportsTo: AgentIdSchema.nullable(),
  worksIn: z.string().nullable(),
  rulesFile: z.literal('AGENTS.md').nullable(),
  // Null when the model can't be read (unlike the summary, the detail adds where it comes from).
  model: z
    .object({
      id: z.string().min(1),
      label: z.string(),
      via: z.string(),
      fallback: z.string().nullable(),
    })
    .nullable(),
  skills: z.array(z.object({ name: z.string().min(1), enabled: z.boolean() })),
  memory: z.array(
    z.object({ id: z.string().min(1), text: z.string(), source: z.string(), at: z.iso.datetime() }),
  ),
  tools: z.array(
    z.object({
      id: z.string().min(1),
      label: z.string(),
      kind: z.enum(['builtin', 'mcp']),
      enabled: z.boolean(),
    }),
  ),
  helpersMax: z.int().nonnegative().nullable(),
  routines: z.array(RoutineSummarySchema),
  channels: z.array(z.object({ platform: z.string(), label: z.string(), connected: z.boolean() })),
  permissions: z.array(
    z.object({
      id: z.string().min(1),
      label: z.string(),
      level: z.enum(['allowed', 'asks', 'never']),
      inherited: z.boolean(),
    }),
  ),
})
export type AgentDetail = z.infer<typeof AgentDetailSchema>

export const RefSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('room'), roomId: z.string().min(1) }),
  z.object({ kind: z.literal('task'), taskId: z.string().min(1) }),
  z.object({ kind: z.literal('run'), runId: z.string().min(1) }),
  z.object({ kind: z.literal('brief'), briefId: z.string().min(1) }),
])
export type Ref = z.infer<typeof RefSchema>

export const ApprovalChoiceSchema = z.enum(['once', 'session', 'always', 'deny'])
export type ApprovalChoice = z.infer<typeof ApprovalChoiceSchema>

export const ApprovalSchema = z.object({
  id: z.string().min(1),
  origin: z.enum(['score-run', 'gateway', 'kanban', 'score-agent']),
  phase: z.enum([
    'guardian_evaluating',
    'escalated',
    'human_pending',
    'decided',
    'executed',
    'blocked',
    'withdrawn',
    'expired',
  ]),
  status: z.enum(['pending', 'approved', 'denied', 'expired', 'withdrawn', 'unknown']),
  actionable: z.boolean(),
  linkedTo: z.string().min(1).nullable(),
  agentId: AgentIdSchema,
  /** Decision 174: the subagent of `agentId` it came from, which the card names; absent: the agent itself. */
  subagentId: z.string().optional(),
  title: z.string(),
  command: z.string(),
  cwd: z.string().nullable(),
  description: z.string(),
  choices: z.array(ApprovalChoiceSchema),
  ...SCORE_AGENT_APPROVAL_FIELDS,
  createdAt: z.iso.datetime(),
  expiresAt: z.iso.datetime().nullable(),
  decision: z
    .object({
      choice: ApprovalChoiceSchema,
      by: z.enum(['you', 'guardian', 'elsewhere', 'timeout', 'rule']),
      at: z.iso.datetime(),
    })
    .nullable(),
  delivery: z.enum(['none', 'intent', 'delivering', 'applied', 'not_pending', 'failed', 'unknown']),
  blocking: z.string().nullable(),
  refs: z.array(RefSchema),
})
export type Approval = z.infer<typeof ApprovalSchema>

export const TaskColumnSchema = z.enum(['planned', 'working', 'in_review', 'needs_you', 'done'])
export type TaskColumn = z.infer<typeof TaskColumnSchema>

export const TaskSummarySchema = z.object({
  id: z.string().min(1),
  key: z.string(),
  title: z.string(),
  column: TaskColumnSchema,
  /** The status word, whoever keeps the task: todo, ready, scheduled, running, review, blocked, done, archived, … */
  hermesStatus: z.string(),
  assignee: AgentIdSchema.nullable(),
  reviewer: AgentIdSchema.nullable(),
  roomId: z.string().min(1).nullable(),
  badge: z
    .object({
      kind: z.enum(TASK_BADGES),
      label: z.string(),
    })
    .nullable(),
  progress: z.number().min(0).max(1).nullable(),
  elapsedSec: z.int().nonnegative().nullable(),
  note: z.string().nullable(),
  updatedAt: z.iso.datetime(),
  /** RT.R5: who keeps the task; absent means Hermes. */
  by: WorkKeeperSchema.optional(),
  ...TASK_NEED_FIELDS,
  /** Only of a task Score keeps that hasn't begun: when it starts (task-start.ts). */
  start: TaskStartSchema.optional(),
  /** Only of a task Score keeps: a time or something from outside began it, not a person; what goes on after it neither. */
  began: z.enum(['schedule', 'outside']).optional(),
})
export type TaskSummary = z.infer<typeof TaskSummarySchema>

export const TaskStepSchema = z.object({
  id: z.string().min(1),
  text: z.string(),
  done: z.boolean(),
})
export type TaskStep = z.infer<typeof TaskStepSchema>

export const TaskActivitySchema = z.object({
  at: z.iso.datetime(),
  agentId: AgentIdSchema.nullable(),
  text: z.string(),
})
export type TaskActivity = z.infer<typeof TaskActivitySchema>

export const TaskDetailSchema = TaskSummarySchema.extend({
  ...{ body: z.string(), opening: TaskOpeningSchema.optional() }, // `opening`: only before it has begun
  createdBy: z.string(),
  steps: z.array(TaskStepSchema),
  activity: z.array(TaskActivitySchema),
  pendingApproval: ApprovalSchema.nullable(),
  dependsOn: z.array(z.string().min(1)),
  blocks: z.array(z.string().min(1)),
  runIds: z.array(z.string().min(1)),
  /** When it was done: always sent for a task Score keeps; absent on older Hermes projections and in the fake adapter. */
  completedAt: z.iso.datetime().nullable().optional(),
  /** The newest brief Score linked this task to; Flow opens that run. Absent when none (or unknown). */
  briefId: z.string().min(1).nullable().optional(),
  /** Legacy numeric run links that Kanban attempts could not map back to an attempt (5.17a-1, only with attempts
   * enabled): `legacyId` is the old id, `reason` says why it stayed unresolved. Absent when attempts are off. */
  unresolvedRunLinks: z
    .array(z.object({ legacyId: z.string().min(1), reason: z.string() }))
    .optional(),
})
export type TaskDetail = z.infer<typeof TaskDetailSchema>

export const RoomSchema = z.object({
  id: z.string().min(1),
  name: z.string(),
  kind: z.enum(['room', 'direct']),
  leadAgentId: AgentIdSchema.nullable(),
  members: z.array(AgentIdSchema),
  unread: z.int().nonnegative(),
  activeAgents: z.array(AgentIdSchema),
  channels: z.array(z.object({ platform: z.string(), label: z.string() })),
  /** Organising (PLAN 5.26), Score-side only; the server always sends them, older fixtures and events may omit them. Pinned rooms list first; archived ones sit behind "Show archived". */
  pinned: z.boolean().optional(),
  archived: z.boolean().optional(),
  projectId: z.string().min(1).nullable().optional(),
  /** 3.20.0: the shared workspace this room works in (§ Workspaces); null/absent = none. */
  workspaceId: z.string().min(1).nullable().optional(),
  /** Explicit tags, else the `#tag` words after the first word of the name. */
  tags: z.array(z.string()).optional(),
  /** Set on a room made from a Hermes session that Score did not start. */
  importedFrom: RoomImportSchema.nullable().optional(),
  /** Opt-in summary of long history (PLAN 7.4a); the server always sends it, absent = off. */
  autoSummary: AutoSummarySchema.optional(),
  /**
   * PLAN 11.1b: `team` = the always-on team room of the new shell (the classic shell leaves it out), `direct` = an
   * agent's one-to-one home, `room` = any other room. The server always sends it; absent = `room`/`direct` by `kind`.
   */
  role: z.enum(['team', 'direct', 'room']).optional(),
  /** `mentions` = @mention hand-offs (D3.2), `exchanges` = agent actions (D3.3). The server always sends it. */
  routing: z.enum(['mentions', 'exchanges']).optional(),
  /** 3.4.0 (decision 136), team rooms only: `true` = the first one, which always holds every ready agent; `false` = one the person made. */
  everyone: z.boolean().optional(),
  /** The board whose chat with its one agent this is (section 28); absent for every other room. */
  boardId: z.string().min(1).optional(),
  /** Agents work here on the goals of this chat, and only for them (decision 241); absent for every other room. */
  goalOf: z.object({ roomId: z.string().min(1), jobId: z.string().min(1) }).optional(),
})
export type Room = z.infer<typeof RoomSchema>

export const TeamRoomCreateRequestSchema = z.object({
  // A plain name; no control characters.
  name: z
    .string()
    .trim()
    .min(1)
    .max(80)
    .regex(/^[^\p{Cc}]+$/u),
  members: z.array(AgentIdSchema).min(1).max(64),
  leadAgentId: AgentIdSchema,
})
export type TeamRoomCreateRequest = z.infer<typeof TeamRoomCreateRequestSchema>
export const TeamRoomsResponseSchema = z.object({
  asOfSeq: z.int().nonnegative(),
  items: z.array(RoomSchema),
})
export type TeamRoomsResponse = z.infer<typeof TeamRoomsResponseSchema>

export const LaneBlockSchema = z.object({
  id: z.string().min(1),
  label: z.string(),
  state: z.enum(['done', 'working', 'planned', 'waiting']),
  start: z.iso.datetime(),
  end: z.iso.datetime().nullable(),
  taskId: z.string().min(1).nullable(),
  runId: z.string().min(1).nullable(),
  /**
   * task = a Kanban task or other exact run; brief = work of a brief with tasks or a plan; chat = plain chat replies of
   * one agent, merged into one band when less than 5 minutes apart. Older stored plan blocks have none: a task.
   */
  kind: z.enum(['task', 'brief', 'chat']).default('task'),
  /** Chat bands only: how many replies the band covers. */
  count: z.int().min(1).optional(),
  /** Kanban attempt blocks only (5.17a-1): the attempt behind the block (`runId` is null for them). */
  attemptId: z.string().regex(/^kr_/).optional(),
  /**
   * Kanban attempt blocks only: Score stopped observing the attempt here; the block ends at this time with a
   * "no longer observed" tail and nothing after it is counted.
   */
  observationEndedAt: z.iso.datetime().nullable().optional(),
  /** Kanban attempt blocks only: `partial` = claim provenance could not be proven. */
  provenance: z.enum(['proven', 'partial']).optional(),
  /** Kanban attempt blocks only: sort key `[startedAt, upstream attempt id]`. Clients sort by it, never by `id`. */
  order: z.tuple([z.iso.datetime(), z.int().nonnegative()]).optional(),
})
export type LaneBlock = z.infer<typeof LaneBlockSchema>

/** What a coding agent's sub-agent did, on the Agent tool call that started it (PLAN 8.7). Counts are the CLI's own. */
export const SubagentSummarySchema = z.object({
  status: z.enum(['running', 'done', 'failed']),
  description: z.string().max(300).nullable(),
  subagentType: z.string().max(100).nullable(),
  toolCalls: z.int().nonnegative().nullable(),
  durationMs: z.int().nonnegative().nullable(),
  totalTokens: z.int().nonnegative().nullable(),
})
export type SubagentSummary = z.infer<typeof SubagentSummarySchema>

export const MessagePartSchema = z.discriminatedUnion('kind', [
  // `via: 'mcp'` marks a message an agent posted through Score's MCP server (PLAN 7.4d); the UI shows a "via MCP" tag.
  // `via: 'telegram'`: the person wrote it there (RT.U5-2); "Telegram" stands beside its time.
  z.object({
    kind: z.literal('text'),
    text: z.string(),
    via: z.enum(['mcp', 'telegram']).optional(),
    // Words of others that the person passed on. They name no agent, and an edit of the message keeps them as they are.
    strangers: z.literal(true).optional(),
    // Written in Telegram as an answer to a message that Score no longer knows, so it came to the usual chat.
    lostReply: z.literal(true).optional(),
    // An agent's words that also go to the person's Telegram (decision 231), and how that went. Only the server sets it.
    toTelegram: z.enum(['waits', 'sent', 'ended', 'unknown']).optional(),
  }),
  z.object({
    kind: z.literal('plan'),
    lanes: z.array(z.object({ agentId: AgentIdSchema, blocks: z.array(LaneBlockSchema) })),
    briefId: z.string().min(1),
  }),
  z.object({ kind: z.literal('tools'), summary: z.string(), runId: z.string().min(1) }),
  // One tool call of a run (PLAN 5.25): redacted, bounded previews. `more`: Score keeps more of the result (steps.ts).
  // PLAN 8.7: a coding agent's sub-agent calls carry `parentCallId` (the Agent call's `callId`); the Agent call carries `subagent`.
  z.object({
    kind: z.literal('tool'),
    tool: z.string().min(1).max(200),
    args: z.string().max(2048),
    result: z.string().max(2048).nullable(),
    status: z.enum(['running', 'ok', 'error']),
    callId: z.string().min(1).max(200).optional(),
    parentCallId: z.string().min(1).max(200).optional(),
    subagent: SubagentSummarySchema.optional(),
    more: z.int().nonnegative().optional(),
    image: z.string().min(1).optional(), // RT.R6-9: the picture this step took (`/api/media/:mediaId`), a Score agent's only
    sources: z.array(WebSourceSchema).min(1).max(WEB_SOURCES_MAX).optional(), // RT.R3-13: the pages a web search rests on
  }),
  z.object({ kind: z.literal('thinking'), text: z.string().max(8192) }), // reasoning: redacted, bounded, shown collapsed
  z.object({
    kind: z.literal('file'),
    path: z.string(),
    added: z.int().nonnegative(),
    removed: z.int().nonnegative(),
  }),
  // An uploaded image (`/api/media/:mediaId`) attached to a human message.
  z.object({ kind: z.literal('image'), mediaId: z.string().min(1) }),
  // An uploaded document (PLAN 5.30; `kind: 'file'` already means a changed file): PDF, DOCX, XLSX or text.
  z.object({
    kind: z.literal('document'),
    mediaId: z.string().min(1),
    name: z.string().min(1).max(200),
    contentType: z.string().min(1).max(128),
    size: z.int().positive(),
    /** Where a PDF/DOCX/XLSX was saved in each addressed agent's workspace. */
    saved: z.array(z.object({ agentId: AgentIdSchema, path: z.string().min(1) })).optional(),
  }),
  // A reference to a file in an agent's workspace (`workspace://<path>`); the bytes are not copied.
  z.object({
    kind: z.literal('workspace'),
    agentId: AgentIdSchema,
    path: z.string().min(1).max(4096),
  }),
  CodeAboutPartSchema,
  z.object({ kind: z.literal('approval'), approvalId: z.string().min(1) }),
  // Long work (decision 240): only its id, so that no text of an agent can pass for a card. The goal itself says the rest.
  z.object({ kind: z.literal('goal'), goalId: z.string().min(1) }),
  // A round of it that is over, or, without a round, its end (decision 241). Only Score writes it.
  z.object({
    kind: z.literal('goal_note'),
    goalId: z.string().min(1),
    round: z.int().positive().nullable(),
  }),
  // PLAN 11.2: a reference to another job, frozen when sent; the agent gets `summary`, never the transcript.
  z.object({
    kind: z.literal('ref'),
    target: z.object({ kind: z.literal('job'), jobId: z.string().min(1) }),
    title: z.string().max(200),
    summary: z.string().max(4096),
    frozenAt: z.iso.datetime(),
  }),
  // PLAN 11.2: a frozen, redacted copy of a one-to-one message shared into a team-room job.
  z.object({
    kind: z.literal('shared'),
    from: z.object({
      roomId: z.string().min(1),
      jobId: z.string().min(1),
      messageId: z.string().min(1),
      agentId: AgentIdSchema.nullable(),
      at: z.iso.datetime(),
    }),
    text: z.string().max(16384),
  }),
  // A short line from Score about the message (PLAN 11.1b): a mention that handed nothing off, an agent action that was
  // ignored or not sent, somebody named who isn't in the room (decision 233). Never agent text.
  z.object({
    kind: z.literal('notice'),
    code: NoticeCodeSchema,
    text: z.string().min(1).max(500),
    /** Only `not_in_room` under the person's own message, in a room that takes members. */
    add: NotInRoomSchema.optional(),
    /** Only `not_in_room`: whom the line is about. */
    outside: z.array(AgentIdSchema).optional(),
  }),
  z.object({
    kind: z.literal('review'),
    verdict: z.enum(['approved', 'changes_requested']),
    taskId: z.string().min(1).nullable(),
  }),
  // A summary of the room's earlier messages (PLAN 7.4a). Text only; the message's author is the agent that wrote it.
  z.object({
    kind: z.literal('summary'),
    /** The newest message the summary covers. */
    coversUntil: z.string().min(1),
    text: z.string().max(16384),
    /** A covered message was rewound, edited or deleted: not used as context until regenerated or edited. */
    stale: z.boolean().optional(),
    /** The person rewrote it. */
    edited: z.boolean().optional(),
  }),
])
export type MessagePart = z.infer<typeof MessagePartSchema>

/** 3.10.0: speed figures of the run behind an agent reply. A figure Score did not measure is null, never guessed. */
export const MessageSpeedSchema = z.object({
  ttftMs: z.number().nonnegative().nullable(),
  tokensPerSecond: z.number().nonnegative().nullable(),
  outputTokens: z.int().nonnegative().nullable(),
})
export type MessageSpeed = z.infer<typeof MessageSpeedSchema>

export const MessageSchema = z.object({
  id: z.string().min(1),
  roomId: z.string().min(1),
  author: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('you') }),
    /** `name`: only when the agent was removed, so an old message keeps it (`GET /api/agents` no longer lists it). */
    z.object({ kind: z.literal('agent'), agentId: AgentIdSchema, name: z.string().optional() }),
  ]),
  to: z.array(AgentIdSchema),
  parts: z.array(MessagePartSchema),
  createdAt: z.iso.datetime(),
  streaming: z.boolean(),
  refs: z.array(RefSchema),
  /** Streaming agent replies: when the run last did anything (text, tool, reasoning, approval). Absent = since `createdAt`. */
  progressAt: z.iso.datetime().nullish(),
  /** RT.CC-10, a coding program's: since when it has sent nothing, by the server's clock; null while a step of it is open. */
  quietSince: z.iso.datetime().nullish(),
  /** Set on the original when a later message of the same sender corrected it (edit and resend). */
  editedBy: z.string().min(1).nullish(),
  /** Set on the corrected message: the id of the message it replaces. */
  edits: z.string().min(1).nullish(),
  /** The job (thread) the message belongs to (PLAN 11.1b). Always set on messages Score sends; when storing, absent
   * means the room's default job. */
  jobId: z.string().min(1).nullish(),
  /**
   * 2.4.0: on a reply written again for the same message (Retry, Try another): the id of the first reply of the group.
   * The room shows the group as one message with its versions.
   */
  alternativeOf: z.string().min(1).nullish(),
  effort: z.string().nullish(),
  /** Decision 182, agent replies: the model the turn was asked to run on when it wasn't the agent's own (a chat's
   * `/model`, Try another). Absent: its own. */
  model: z.string().nullish(),
  /**
   * 3.5.0, agent replies only: `true` when it answers the person's own message (Retry and Try another apply), `false`
   * for a reply from a hand-off, a summary or an orchestration turn. Absent when Score doesn't know (older or imported
   * messages): the server still decides on Retry.
   */
  retryable: z.boolean().optional(),
  /** 3.10.0, finished agent replies: the speed of the run behind it. Absent/null = not measured. */
  speed: MessageSpeedSchema.nullish(),
})
export type Message = z.infer<typeof MessageSchema>

/** 2.4.0: `another` asks the agent for a different answer (Try another); without it Retry repeats the turn. */
export const RetryReplyRequestSchema = z.object({ another: z.boolean().optional() }).strict()
export type RetryReplyRequest = z.infer<typeof RetryReplyRequestSchema>

export const RunSummarySchema = z.object({
  id: z.string().min(1),
  agentId: AgentIdSchema,
  origin: z.enum(['score', 'kanban', 'gateway', 'cron']),
  status: z.enum([
    'queued',
    'running',
    'waiting_for_approval',
    'completed',
    'failed',
    'cancelled',
    'interrupted',
  ]),
  startedAt: z.iso.datetime(),
  endedAt: z.iso.datetime().nullable(),
  model: z.string().nullable(),
  toolsUsed: z.array(z.string()),
  tokens: z.object({ input: z.int().nonnegative(), output: z.int().nonnegative() }).nullable(),
  costUsd: z.number().nonnegative().nullable(),
  /** Absent = `hermes`. */
  runtime: RuntimeSchema.optional(),
  /** How to read `costUsd`; absent = `reported`. A coding CLI that gives no cost says `unknown` with `costUsd: null`. */
  costKind: CostKindSchema.optional(),
  refs: z.array(RefSchema),
  gaps: z.array(
    z.object({ from: z.iso.datetime(), to: z.iso.datetime().nullable(), reason: z.string() }),
  ),
})
export type RunSummary = z.infer<typeof RunSummarySchema>

export const HandoffSchema = z.object({
  id: z.string().min(1),
  /** `agentId: null` = the Unattributed lane (a Kanban attempt whose claiming profile is unknown). */
  from: z.object({ agentId: AgentIdSchema.nullable(), blockId: z.string().min(1) }),
  to: z.object({ agentId: AgentIdSchema.nullable(), blockId: z.string().min(1) }),
  kind: z.enum(['handoff', 'review', 'sent_back']),
  at: z.iso.datetime(),
})
export type Handoff = z.infer<typeof HandoffSchema>

export const SystemStatusSchema = z.object({
  mode: z.enum(['live', 'fake']),
  hermes: z.object({
    version: z.string().nullable(),
    reachable: z.boolean(),
    apiServer: z.boolean(),
    capabilities: z.array(z.string()),
    servedProfiles: z.array(AgentIdSchema),
    neverSeen: z.literal(true).optional(),
  }),
  bridge: z.object({
    producers: z.int().nonnegative(),
    lastSeenAt: z.iso.datetime().nullable(),
    isolation: z.enum(['in_process', 'host', 'unknown']),
  }),
  compatibility: z.object({
    fingerprint: z.string(),
    tested: z.boolean(),
    disabled: z.array(z.string()),
  }),
  agentIsolation: z.enum(['same_user', 'sandboxed', 'unknown']),
  degraded: z.array(z.string()),
})
export type SystemStatus = z.infer<typeof SystemStatusSchema>

export const LogLineSchema = z.object({
  id: z.string().min(1),
  at: z.iso.datetime(),
  agentId: AgentIdSchema,
  kind: z.enum(['tool', 'message', 'handoff', 'approval', 'system']),
  text: z.string(),
  // PLAN 8.7: only on `kind: 'tool'` lines of a coding agent that used sub-agents.
  callId: z.string().min(1).max(200).optional(),
  parentCallId: z.string().min(1).max(200).optional(),
  subagent: SubagentSummarySchema.optional(),
})
export type LogLine = z.infer<typeof LogLineSchema>

export const WatchFrameSchema = z
  .object({
    seq: z.int().positive(),
    at: z.iso.datetime(),
    agentId: AgentIdSchema,
    runId: z.string().min(1).nullable(),
    surface: z.enum(['terminal', 'editor', 'browser']),
    terminal: z
      .object({
        cwd: z.string(),
        command: z.string(),
        output: z.string().refine((output) => {
          // The contract caps UTF-8 bytes, including multibyte text, rather than JS code units.
          return new TextEncoder().encode(output).length <= 65536
        }, 'Terminal output must be at most 64 KB'),
        status: z.enum(['running', 'ok', 'error', 'paused']),
      })
      .optional(),
    editor: z
      .object({ path: z.string(), diff: z.string(), language: z.string().nullable() })
      .optional(),
    browser: WatchBrowserSchema.optional(),
    caption: z.string(),
    // C1: a coding agent's sub-agent step carries the callId of the Agent call that started it (as on tool parts, PLAN 8.7).
    parentCallId: z.string().min(1).max(200).optional(),
  })
  .refine((frame) => frame[frame.surface] !== undefined, {
    message: 'The payload for the selected surface is required',
    path: ['surface'],
  })
export type WatchFrame = z.infer<typeof WatchFrameSchema>

// Kanban attempts (PLAN 5.17a-1, behind SCORE_KANBAN_ATTEMPTS). A worker attempt is Score's own record of one
// claim-to-close stretch of a Kanban task. It is not a `RunSummary`: tools, session and model are not observed.

/** A task qualified by the lineage of the board it came from. Only `current: true` refs may navigate or act. */
export const TaskRefSchema = z.object({
  taskId: z.string().min(1),
  historyId: z.string().min(1),
  current: z.boolean(),
})
export type TaskRef = z.infer<typeof TaskRefSchema>

export const AttemptStatusSchema = z.enum([
  'running',
  'completed',
  'failed',
  'blocked',
  'review_handoff',
  'changes_requested',
  'ended_unknown',
])
export type AttemptStatus = z.infer<typeof AttemptStatusSchema>

export const AttemptSummarySchema = z.object({
  /** Opaque (`kr_<uuid>`): never parsed, never sorted by. */
  id: z.string().regex(/^kr_/),
  kind: z.literal('kanban'),
  /** The frozen claim profile; null = unknown (never the task's current assignee). */
  agentId: AgentIdSchema.nullable(),
  role: z.enum(['implementer', 'reviewer']).nullable(),
  status: AttemptStatusSchema,
  closureReason: z.string().nullable(),
  startedAt: z.iso.datetime(),
  endedAt: z.iso.datetime().nullable(),
  /** Set when observation stopped before the attempt ended; never an end time. */
  observationEndedAt: z.iso.datetime().nullable(),
  /** `partial` = the claim could not be proven (provenance unknown). */
  evidence: z.enum(['proven', 'partial']),
  /** Same as `task.taskId`. */
  taskId: z.string().min(1),
  task: TaskRefSchema,
  /** `[startedAt, upstream attempt id]`: the only valid sort key. */
  order: z.tuple([z.iso.datetime(), z.int().nonnegative()]),
  /** Observations of this attempt that were refused as contradictions (terminal -> open and similar). */
  refusedUpdates: z.int().nonnegative(),
  /** Always null: null = not observed (never `[]`). */
  tools: z.null(),
  session: z.null(),
  model: z.null(),
})
export type AttemptSummary = z.infer<typeof AttemptSummarySchema>

/** `GET /api/attempts/:id`: the summary plus what the task looked like when Score last observed the attempt. */
export const AttemptDetailSchema = AttemptSummarySchema.extend({
  taskSnapshot: z
    .object({ title: z.string().max(300), status: z.string(), assignee: z.string().nullable() })
    .nullable(),
})
export type AttemptDetail = z.infer<typeof AttemptDetailSchema>

/** What a time-ordered list of work holds: gateway/Score runs and Kanban attempts. */
export const WorkItemSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('run'), run: RunSummarySchema }),
  z.object({ kind: z.literal('attempt'), attempt: AttemptSummarySchema }),
])
export type WorkItem = z.infer<typeof WorkItemSchema>
