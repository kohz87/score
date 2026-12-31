import { SubagentRowSchema, SubagentsChangedSchema } from './subagents.ts'
import { EffortChangedSchema } from './efforts.ts'
import { ModelChangedSchema } from './chat-models.ts'
import { z } from 'zod'
import { AgentQuestionSchema } from './questions.ts'
import { RoomProjectSchema } from './conversations.ts'
import { KnowledgeChangedSchema } from './knowledge.ts'
import { BriefSummarySchema } from './briefs.ts'
import { RoomVersionSchema } from './versions.ts'
import { RoomDeletedSchema, SessionCompactedSchema } from './compaction.ts'
import { GlobalFenceSchema, OrchestrationSummarySchema } from './orchestration.ts'
import { WorkflowRunSummarySchema } from './workflows.ts'
import { LookChangedSchema } from './themes.ts'
import { AppDataChangedSchema, AppUpsertedSchema } from './apps.ts'
import { ConnectorUpdatedSchema } from './connector-sign-in.ts'
import { CodeFolderChangedSchema, CodeThingChangedSchema } from './code.ts'
import { GoalChangedSchema } from './goals.ts'
import { HomeChangedSchema } from './home.ts'
import { LongWorkChangedSchema } from './long-work.ts'
import { WorkStatusChangedSchema } from './work-status.ts'
import { BoardChangedSchema, BoardUpsertedSchema } from './boards.ts'
import { ExchangeSchema, JobDeletedSchema, JobSchema, RoomPinsChangedSchema } from './exchanges.ts'
import {
  AgentIdSchema,
  AgentSummarySchema,
  AttemptSummarySchema,
  ApprovalSchema,
  HandoffSchema,
  LaneBlockSchema,
  LogLineSchema,
  MessagePartSchema,
  MessageSpeedSchema,
  MessageSchema,
  RoomSchema,
  RefSchema,
  RunSummarySchema,
  SystemStatusSchema,
  TaskActivitySchema,
  TaskSummarySchema,
  WatchFrameSchema,
} from './types.ts'

export const MessageDeltaSchema = z.object({
  messageId: z.string().min(1),
  roomId: z.string().min(1),
  append: z.string(),
})
export type MessageDelta = z.infer<typeof MessageDeltaSchema>

export const MessageCompletedSchema = z.object({
  messageId: z.string().min(1),
  roomId: z.string().min(1),
  /** The authoritative final parts: completion can add a plan, tools summary or notice no delta carried. */
  parts: z.array(MessagePartSchema).optional(),
  /** 3.10.0: the speed of the run behind the reply, known only once it ended. */
  speed: MessageSpeedSchema.nullish(),
  /** The agent goes on in a message further down (`Message.goesOn`): this is not the end of its turn. */
  goesOn: z.boolean().optional(),
})
export type MessageCompleted = z.infer<typeof MessageCompletedSchema>

/** A message removed from Score (Score-side only: Hermes sessions and runs are untouched). */
export const MessageDeletedSchema = z.object({
  roomId: z.string().min(1),
  messageId: z.string().min(1),
})
export type MessageDeleted = z.infer<typeof MessageDeletedSchema>

/** A message changed in place; today only the original of an edit gets its `editedBy`. */
export const MessageUpdatedSchema = z.object({
  roomId: z.string().min(1),
  messageId: z.string().min(1),
  /** Absent when the update does not concern it. */
  editedBy: z.string().min(1).nullable().optional(),
  /** The message's new parts (a summary edited or marked stale, PLAN 7.4a); they replace the cached parts. */
  parts: z.array(MessagePartSchema).optional(),
  /** `false`: what stood further down of this reply is gone. Absent when the update does not concern it. */
  goesOn: z.boolean().optional(),
})
export type MessageUpdated = z.infer<typeof MessageUpdatedSchema>

/** A streaming reply did something other than write text (a tool call, reasoning, an approval): its stall clock restarts. */
export const MessageProgressedSchema = z.object({
  roomId: z.string().min(1),
  messageId: z.string().min(1),
  at: z.iso.datetime(),
  /** The reply's new `quietSince`. Absent: the reply is not of a coding program. */
  quietSince: z.iso.datetime().nullable().optional(),
})
export type MessageProgressed = z.infer<typeof MessageProgressedSchema>

export const TypingSchema = z.object({
  roomId: z.string().min(1),
  agentId: AgentIdSchema,
  text: z.string().nullable(),
})
export type Typing = z.infer<typeof TypingSchema>

export const TaskActivityDataSchema = z.object({
  taskId: z.string().min(1),
  item: TaskActivitySchema,
})
export type TaskActivityData = z.infer<typeof TaskActivityDataSchema>

export const LaneUpsertedSchema = z.object({
  briefId: z.string().min(1).nullable(),
  agentId: AgentIdSchema,
  block: LaneBlockSchema,
})
export type LaneUpserted = z.infer<typeof LaneUpsertedSchema>

export const HandoffCreatedSchema = z.object({
  briefId: z.string().min(1).nullable(),
  handoff: HandoffSchema,
})
export type HandoffCreated = z.infer<typeof HandoffCreatedSchema>

export const GapRecordedSchema = z.object({
  source: z.string(),
  runId: z.string().min(1).nullable(),
  from: z.iso.datetime(),
  to: z.iso.datetime().nullable(),
  reason: z.string(),
})
export type GapRecorded = z.infer<typeof GapRecordedSchema>

export const MemorySavedSchema = z.object({
  agentIds: z.array(AgentIdSchema),
  text: z.string(),
  source: RefSchema.nullable(),
})
export type MemorySaved = z.infer<typeof MemorySavedSchema>

export const StreamEnvelopeSchema = z.object({
  seq: z.int().positive(),
  ts: z.iso.datetime(),
  type: z.string(),
  data: z.record(z.string(), z.unknown()),
})
export type StreamEnvelope = z.infer<typeof StreamEnvelopeSchema>

export const StreamEventSchema = z.discriminatedUnion('type', [
  StreamEnvelopeSchema.extend({ type: z.literal('system.status'), data: SystemStatusSchema }),
  StreamEnvelopeSchema.extend({ type: z.literal('agent.updated'), data: AgentSummarySchema }),
  StreamEnvelopeSchema.extend({ type: z.literal('room.upserted'), data: RoomSchema }),
  StreamEnvelopeSchema.extend({ type: z.literal('job.upserted'), data: JobSchema }),
  StreamEnvelopeSchema.extend({ type: z.literal('subagent.upserted'), data: SubagentRowSchema }),
  StreamEnvelopeSchema.extend({ type: z.literal('effort.changed'), data: EffortChangedSchema }),
  StreamEnvelopeSchema.extend({
    type: z.literal('long-work.changed'),
    data: LongWorkChangedSchema,
  }),
  StreamEnvelopeSchema.extend({
    type: z.literal('work-status.changed'),
    data: WorkStatusChangedSchema,
  }),
  StreamEnvelopeSchema.extend({ type: z.literal('model.changed'), data: ModelChangedSchema }),
  StreamEnvelopeSchema.extend({
    type: z.literal('subagents.changed'),
    data: SubagentsChangedSchema,
  }),
  StreamEnvelopeSchema.extend({ type: z.literal('job.deleted'), data: JobDeletedSchema }),
  StreamEnvelopeSchema.extend({ type: z.literal('exchange.upserted'), data: ExchangeSchema }),
  StreamEnvelopeSchema.extend({
    type: z.literal('room.pins.changed'),
    data: RoomPinsChangedSchema,
  }),
  StreamEnvelopeSchema.extend({ type: z.literal('room.deleted'), data: RoomDeletedSchema }),
  StreamEnvelopeSchema.extend({
    type: z.literal('session.compacted'),
    data: SessionCompactedSchema,
  }),
  StreamEnvelopeSchema.extend({
    type: z.literal('room-project.upserted'),
    data: RoomProjectSchema,
  }),
  StreamEnvelopeSchema.extend({ type: z.literal('message.created'), data: MessageSchema }),
  StreamEnvelopeSchema.extend({ type: z.literal('message.delta'), data: MessageDeltaSchema }),
  StreamEnvelopeSchema.extend({
    type: z.literal('message.completed'),
    data: MessageCompletedSchema,
  }),
  StreamEnvelopeSchema.extend({ type: z.literal('message.deleted'), data: MessageDeletedSchema }),
  StreamEnvelopeSchema.extend({ type: z.literal('message.updated'), data: MessageUpdatedSchema }),
  StreamEnvelopeSchema.extend({
    type: z.literal('message.progressed'),
    data: MessageProgressedSchema,
  }),
  StreamEnvelopeSchema.extend({
    type: z.literal('room.version.created'),
    data: RoomVersionSchema,
  }),
  StreamEnvelopeSchema.extend({
    type: z.literal('knowledge.changed'),
    data: KnowledgeChangedSchema,
  }),
  StreamEnvelopeSchema.extend({ type: z.literal('typing'), data: TypingSchema }),
  StreamEnvelopeSchema.extend({ type: z.literal('approval.requested'), data: ApprovalSchema }),
  StreamEnvelopeSchema.extend({ type: z.literal('approval.updated'), data: ApprovalSchema }),
  StreamEnvelopeSchema.extend({ type: z.literal('question.requested'), data: AgentQuestionSchema }),
  StreamEnvelopeSchema.extend({ type: z.literal('question.updated'), data: AgentQuestionSchema }),
  StreamEnvelopeSchema.extend({ type: z.literal('task.upserted'), data: TaskSummarySchema }),
  StreamEnvelopeSchema.extend({ type: z.literal('task.activity'), data: TaskActivityDataSchema }),
  StreamEnvelopeSchema.extend({ type: z.literal('lane.upserted'), data: LaneUpsertedSchema }),
  StreamEnvelopeSchema.extend({ type: z.literal('handoff.created'), data: HandoffCreatedSchema }),
  StreamEnvelopeSchema.extend({ type: z.literal('brief.upserted'), data: BriefSummarySchema }),
  StreamEnvelopeSchema.extend({
    type: z.literal('orchestration.upserted'),
    data: OrchestrationSummarySchema,
  }),
  StreamEnvelopeSchema.extend({
    type: z.literal('workflow.run.upserted'),
    data: WorkflowRunSummarySchema,
  }),
  StreamEnvelopeSchema.extend({
    type: z.literal('orchestration.fence.updated'),
    data: GlobalFenceSchema,
  }),
  StreamEnvelopeSchema.extend({ type: z.literal('run.updated'), data: RunSummarySchema }),
  StreamEnvelopeSchema.extend({ type: z.literal('attempt.updated'), data: AttemptSummarySchema }),
  StreamEnvelopeSchema.extend({ type: z.literal('gap.recorded'), data: GapRecordedSchema }),
  StreamEnvelopeSchema.extend({ type: z.literal('log.line'), data: LogLineSchema }),
  StreamEnvelopeSchema.extend({ type: z.literal('watch.frame'), data: WatchFrameSchema }),
  StreamEnvelopeSchema.extend({ type: z.literal('memory.saved'), data: MemorySavedSchema }),
  // Themes (PLAN 9.1): the shared look changed, so other open devices switch.
  StreamEnvelopeSchema.extend({ type: z.literal('look.changed'), data: LookChangedSchema }),
  // Home (RT.U5, section 31).
  StreamEnvelopeSchema.extend({ type: z.literal('home.changed'), data: HomeChangedSchema }),
  // Long work (section 34). Ids only.
  StreamEnvelopeSchema.extend({ type: z.literal('goal.changed'), data: GoalChangedSchema }),
  // Boards (RT.U2, section 28).
  StreamEnvelopeSchema.extend({ type: z.literal('board.changed'), data: BoardChangedSchema }),
  StreamEnvelopeSchema.extend({ type: z.literal('board.upserted'), data: BoardUpsertedSchema }),
  // Apps (RT.U3, section 29).
  StreamEnvelopeSchema.extend({ type: z.literal('app.upserted'), data: AppUpsertedSchema }),
  StreamEnvelopeSchema.extend({ type: z.literal('app.data.changed'), data: AppDataChangedSchema }),
  // Code (RT.U4, section 30). Ids and the folder only: this stream isn't kept from a browser that isn't paired.
  StreamEnvelopeSchema.extend({
    type: z.literal('code.command.updated'),
    data: CodeThingChangedSchema,
  }),
  StreamEnvelopeSchema.extend({
    type: z.literal('code.ask.updated'),
    data: CodeThingChangedSchema,
  }),
  StreamEnvelopeSchema.extend({
    type: z.literal('code.folder.changed'),
    data: CodeFolderChangedSchema,
  }),
  StreamEnvelopeSchema.extend({
    type: z.literal('line-comment.upserted'),
    data: CodeThingChangedSchema,
  }),
  // Connectors (RT.R3-10, section 24).
  StreamEnvelopeSchema.extend({
    type: z.literal('connector.updated'),
    data: ConnectorUpdatedSchema,
  }),
])
export type StreamEvent = z.infer<typeof StreamEventSchema>

export const StreamHelloSchema = z.object({
  type: z.literal('stream.hello'),
  seq: z.never().optional(),
  data: z.object({
    epoch: z.string().min(1),
    headSeq: z.int().nonnegative(),
    mode: z.enum(['live', 'fake']),
    system: SystemStatusSchema,
  }),
})
export type StreamHello = z.infer<typeof StreamHelloSchema>

export const StreamResetSchema = z.object({
  type: z.literal('stream.reset'),
  seq: z.never().optional(),
  data: z.object({ reason: z.enum(['pruned', 'epoch', 'future_cursor']) }),
})
export type StreamReset = z.infer<typeof StreamResetSchema>

export const StreamControlFrameSchema = z.discriminatedUnion('type', [
  StreamHelloSchema,
  StreamResetSchema,
])
export type StreamControlFrame = z.infer<typeof StreamControlFrameSchema>

export const ParsedStreamFrameSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('event'), event: StreamEventSchema }),
  z.object({ kind: z.literal('control'), frame: StreamControlFrameSchema }),
  z.object({ kind: z.literal('unknown'), type: z.string() }),
])
export type ParsedStreamFrame = z.infer<typeof ParsedStreamFrameSchema>

const frameTypeSchema = z.object({ type: z.string() })
const eventTypes = new Set<string>(StreamEventSchema.options.map((event) => event.shape.type.value))

// Accept decoded JSON or the SSE data string. Invalid known frames still fail validation.
export function parseStreamFrame(json: unknown): ParsedStreamFrame {
  const value: unknown = typeof json === 'string' ? JSON.parse(json) : json
  const { type } = frameTypeSchema.parse(value)
  if (type === 'stream.hello' || type === 'stream.reset') {
    return { kind: 'control', frame: StreamControlFrameSchema.parse(value) }
  }
  if (eventTypes.has(type)) {
    return { kind: 'event', event: StreamEventSchema.parse(value) }
  }
  return { kind: 'unknown', type }
}
