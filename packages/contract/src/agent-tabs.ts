import { z } from 'zod'
import { ApiPriceSchema } from './reports-coding.ts'
import {
  AgentDetailSchema,
  AgentIdSchema,
  AttemptSummarySchema,
  RunSummarySchema,
} from './types.ts'

// Contract §8: response bodies of the Team tabs (skills, skills hub, memory).
export const SkillItemSchema = AgentDetailSchema.shape.skills.element
export const MemoryItemSchema = AgentDetailSchema.shape.memory.element
export const HubSkillSchema = z.object({
  name: z.string(),
  identifier: z.string().min(1),
  source: z.string(),
  trust: z.string(),
  description: z.string(),
})
export const SkillsResponseSchema = z.object({ items: AgentDetailSchema.shape.skills })
export const SkillHubResponseSchema = z.object({ items: z.array(HubSkillSchema) })
export const MemoryPageSchema = z.object({
  items: AgentDetailSchema.shape.memory,
  nextCursor: z.string().nullable(),
  // false when Hermes offers no way to change single entries; absent means writable, as it is for Score agents.
  writable: z.boolean().optional(),
})
export type SkillItem = z.infer<typeof SkillItemSchema>
export type MemoryItem = z.infer<typeof MemoryItemSchema>
export type HubSkill = z.infer<typeof HubSkillSchema>
export type SkillsResponse = z.infer<typeof SkillsResponseSchema>
export type SkillHubResponse = z.infer<typeof SkillHubResponseSchema>
export type MemoryPage = z.infer<typeof MemoryPageSchema>

// Contract §8: requests of the skills and memory tabs, the same for every engine.
const NoNul = (value: string) => !value.includes('\0')
export const PatchSkillSchema = z.object({ enabled: z.boolean() }).strict()
export const AddMemorySchema = z
  .object({
    text: z
      .string()
      .refine(NoNul)
      .refine((value) => value.trim().length > 0)
      .refine((value) => value.length <= 2000)
      // The store splits entries on a section sign line, so one entry may not contain it.
      .refine((value) => !/(^|\n)\s*§\s*(\n|$)/.test(value)),
  })
  .strict()
export const SkillNameSchema = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/)
export const MemoryIdSchema = z.string().regex(/^[mu]-[0-9a-f]{12}$/)
export const MemoryQuerySchema = z.object({
  q: z.string().refine(NoNul).max(200).optional(),
  cursor: z
    .string()
    .regex(/^\d{1,6}$/)
    .optional(),
})

// Contract §25: the team's skills for Score agents. An answer has no upper limits: whatever is stored can be read.
export const TeamSkillNameSchema = z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/)
/** SHA-256 over a skill's sorted paths and texts, in hex. */
const SkillDigest = z.string().regex(/^[0-9a-f]{64}$/)
export const TeamSkillSchema = z.object({
  name: TeamSkillNameSchema,
  description: z.string().min(1),
  /** Of all files. A save sends it back as `baseDigest`. */
  digest: SkillDigest,
  files: z.array(z.object({ path: z.string().min(1), bytes: z.int().nonnegative() })),
  /** The agents that may load it. */
  agents: z.array(AgentIdSchema),
  updatedAt: z.iso.datetime(),
})
export const TeamSkillsResponseSchema = z.object({ items: z.array(TeamSkillSchema) })
const SkillFilePath = z.string().min(1).max(200).refine(NoNul)
/** One text file of a skill, as it is sent and read. */
export const TeamSkillFileSchema = z.object({ path: z.string().min(1), text: z.string() })
export const PutTeamSkillRequestSchema = z
  .object({
    /** All files of the skill: one that is left out is removed. */
    files: z
      .array(z.object({ path: SkillFilePath, text: z.string().max(262_144) }).strict())
      .min(1)
      .max(64),
    /** The skill this one replaces; without it the skill has to be new. */
    baseDigest: SkillDigest.optional(),
  })
  .strict()
export const TeamSkillFileQuerySchema = z.object({ path: SkillFilePath }).strict()
export const TeamSkillRemovedSchema = z.object({ name: TeamSkillNameSchema })
export type TeamSkill = z.infer<typeof TeamSkillSchema>
export type TeamSkillsResponse = z.infer<typeof TeamSkillsResponseSchema>
export type TeamSkillFile = z.infer<typeof TeamSkillFileSchema>
export type PutTeamSkillRequest = z.infer<typeof PutTeamSkillRequestSchema>
export type TeamSkillRemoved = z.infer<typeof TeamSkillRemovedSchema>

// Contract §8: Channels and History tabs.
export const AgentChannelSchema = z.object({
  platform: z.string().min(1),
  label: z.string().min(1),
  status: z.enum(['connected', 'disconnected']),
  detail: z.string().nullable(),
  /** The exact command to run in a terminal; Score never runs the interactive setup itself. */
  connectCommand: z.string().min(1),
})
export const AgentChannelsResponseSchema = z.object({ items: z.array(AgentChannelSchema) })
export const HistoryOutcomeSchema = z.enum([
  'completed',
  'failed',
  'stopped',
  'interrupted',
  'waiting',
  'running',
  'unknown',
])
export const AgentHistoryItemSchema = z.object({
  runId: z.string().min(1),
  title: z.string(),
  origin: RunSummarySchema.shape.origin,
  outcome: HistoryOutcomeSchema,
  startedAt: z.iso.datetime(),
  durationSec: z.int().nonnegative().nullable(),
  model: z.string().nullable(),
  costUsd: z.number().nonnegative().nullable(),
  /** RT.U1-36: a coding agent's run with tokens, at API prices. A gauge, beside `costUsd`, which limits count with. */
  apiPrice: ApiPriceSchema.optional(),
  task: z.object({ id: z.string().min(1), title: z.string() }).nullable(),
  brief: z.object({ id: z.string().min(1), title: z.string() }).nullable(),
  /** First Watch frame of this run, for "Replay in Watch"; null when no frames were recorded. */
  replaySeq: z.int().positive().nullable(),
  /** A Kanban attempt row (5.17a-1; `runId` is then its `kr_` id and there is no replay). Absent for runs. */
  attempt: AttemptSummarySchema.optional(),
})
export const AgentHistoryPageSchema = z.object({
  items: z.array(AgentHistoryItemSchema),
  nextCursor: z.string().nullable(),
})
export type AgentChannel = z.infer<typeof AgentChannelSchema>
export type AgentChannelsResponse = z.infer<typeof AgentChannelsResponseSchema>
export type HistoryOutcome = z.infer<typeof HistoryOutcomeSchema>
export type AgentHistoryItem = z.infer<typeof AgentHistoryItemSchema>
export type AgentHistoryPage = z.infer<typeof AgentHistoryPageSchema>

// Contract §8: the agent's Hermes todo list (read-only), shown on Overview and in the Now thread.
export const AgentTodoSchema = z.object({
  id: z.string().max(200),
  content: z.string().max(2000),
  status: z.enum(['pending', 'in_progress', 'completed', 'cancelled']),
  /** Id of the parent item when this one is a subtask. */
  parent: z.string().max(200).optional(),
})
export const AgentTodosSchema = z
  .object({
    todos: z.array(AgentTodoSchema).max(200),
    revision: z.number().int().nonnegative(),
    /** When the list was last written, from the Hermes message that carried it. */
    updatedAt: z.string(),
  })
  .nullable()
export type AgentTodo = z.infer<typeof AgentTodoSchema>
export type AgentTodos = z.infer<typeof AgentTodosSchema>
