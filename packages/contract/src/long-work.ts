import { z } from 'zod'

// §8 Long work of a coding agent (LW-2): what a long turn does now, for a screen that comes later. Data only: nothing here
// decides anything.

/** Of each list, the newest so many are kept; `…Left` says how many older ones aren't shown. */
export const LONG_WORK_MOST = { steps: 100, commands: 50, agents: 50 } as const
/** How much of the end of a command's output is kept. */
export const LONG_WORK_OUTPUT_BYTES = 8 * 1024

const Text = z.string().max(500)
const Id = z.string().min(1).max(200)
const Count = z.int().nonnegative()
const Times = { startedAt: z.iso.datetime(), endedAt: z.iso.datetime().nullable() }

/** `stopped`: ended from outside, by a Stop or with the turn. */
export const LongWorkEndSchema = z.enum(['running', 'done', 'failed', 'stopped'])
export type LongWorkEnd = z.infer<typeof LongWorkEndSchema>

export const LongWorkStepSchema = z.object({
  id: Id,
  text: Text,
  state: z.enum(['to_do', 'doing', 'done']),
})
/** A command that runs beside the agent's work. */
export const LongWorkCommandSchema = z.object({
  id: Id,
  text: Text,
  state: LongWorkEndSchema,
  /** Null while it runs, or when the program didn't say. */
  exitCode: z.int().nullable(),
  ...Times,
})
/** An agent that this one started itself. */
export const LongWorkAgentSchema = z.object({
  id: Id,
  name: Text,
  kind: Text.nullable(),
  state: LongWorkEndSchema,
  /** What it did last, in the program's words. */
  doing: Text.nullable(),
  /** The program named this one as who asks, and it waits for the person's yes. */
  asks: z.boolean().optional(),
  tokens: Count.nullable(),
  /** Its tool calls so far. */
  calls: Count.nullable(),
  ...Times,
})

export const LongWorkSchema = z.object({
  runId: Id,
  /** `waiting`: only commands in the background or its own agents are at work. `asking`: a question is open. */
  state: z.enum(['working', 'waiting', 'asking', 'ended']),
  /** What it does now, in one line; null when nothing is known. */
  now: Text.nullable(),
  steps: z.array(LongWorkStepSchema).max(LONG_WORK_MOST.steps),
  stepsLeft: Count,
  commands: z.array(LongWorkCommandSchema).max(LONG_WORK_MOST.commands),
  commandsLeft: Count,
  agents: z.array(LongWorkAgentSchema).max(LONG_WORK_MOST.agents),
  agentsLeft: Count,
  /** Those of the left out that failed. Not there: none did. */
  failedLeft: z.array(Id).optional(),
  updatedAt: z.iso.datetime(),
})
export type LongWork = z.infer<typeof LongWorkSchema>
export type LongWorkStep = z.infer<typeof LongWorkStepSchema>
export type LongWorkCommand = z.infer<typeof LongWorkCommandSchema>
export type LongWorkAgent = z.infer<typeof LongWorkAgentSchema>

/** The event `long-work.changed`: small, as it comes often; the lists are read from the route. */
export const LongWorkChangedSchema = LongWorkSchema.pick({
  ...{ runId: true, state: true, now: true, updatedAt: true },
})
/** `GET /api/coding-agents/runs/:runId/work`; null: this turn isn't long work. */
export const LongWorkResponseSchema = z.object({ work: LongWorkSchema.nullable() })
export type LongWorkResponse = z.infer<typeof LongWorkResponseSchema>
/** `GET /api/coding-agents/runs/:runId/commands/:commandId/output`: the end of what it wrote. */
export const LongWorkOutputSchema = z.object({ text: z.string(), cut: z.boolean() })
export type LongWorkOutput = z.infer<typeof LongWorkOutputSchema>
