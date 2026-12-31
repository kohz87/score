import { z } from 'zod'
import { LongWorkEndSchema, LongWorkSchema } from './long-work.ts'

// §8 What runs beside the turns of a chat (decision 246): commands in the background and the agents that an agent started itself.

/** Of what runs or failed, and of what is over. What runs is never what is left out. */
export const RUNNING_MOST = 100

const Id = z.string().min(1).max(200)

export const RunningItemSchema = z.object({
  runId: Id,
  /** Of the task, within its turn. */
  id: Id,
  agentId: Id,
  kind: z.enum(['command', 'agent']),
  name: z.string().max(500),
  state: LongWorkEndSchema,
  exitCode: z.int().nullable(),
  startedAt: z.iso.datetime(),
  endedAt: z.iso.datetime().nullable(),
  /** The program can end this one alone. */
  canStop: z.boolean(),
  /** The turn itself is done and waits for this one only. */
  only: z.boolean(),
  /**
   * What an own agent that runs does now, in the program's words; null: it hasn't begun a step. Not there: nothing tells of it, as of a
   * command. An older page or server leaves out this and `asks` and goes on.
   */
  step: z.string().max(500).nullable().optional(),
  /** This own agent waits for the person's yes. Only when the program itself named it, never a guess. */
  asks: z.boolean().optional(),
})
export type RunningItem = z.infer<typeof RunningItemSchema>

/** A long turn of this chat that is at work. */
export const RunningTurnSchema = LongWorkSchema.pick({
  ...{ runId: true, state: true, now: true, steps: true, stepsLeft: true },
}).extend({
  ...{ agentId: Id, roomId: Id, messageId: Id, startedAt: z.iso.datetime() },
  /** `now` has the model's own words for its command, not the command. */
  nowSaid: z.literal(true).optional(),
})
export type RunningTurn = z.infer<typeof RunningTurnSchema>

export const ChatRunningSchema = z.object({
  /** The server's clock, so that a page with another one counts right. */
  at: z.iso.datetime(),
  turns: z.array(RunningTurnSchema),
  /** What runs, and what failed and wasn't looked at yet; the oldest first. */
  items: z.array(RunningItemSchema).max(RUNNING_MOST),
  itemsLeft: z.int().nonnegative(),
  /** What is over, the newest first. */
  over: z.array(RunningItemSchema).max(RUNNING_MOST),
})
export type ChatRunning = z.infer<typeof ChatRunningSchema>

/** `GET /api/coding-agents/at-work?roomId&jobId?` */
export const ChatRunningResponseSchema = z.object({
  asOfSeq: z.int().nonnegative(),
  running: ChatRunningSchema,
})
