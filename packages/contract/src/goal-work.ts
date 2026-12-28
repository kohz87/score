import { z } from 'zod'
import { AgentIdSchema } from './types.ts'

// What works on a goal, for whoever shows it (decision 241; contract section 34). The card itself is in `goals.ts`.

export const GoalFileSchema = z.object({
  path: z.string(),
  /** Null: not a text. */
  added: z.int().nullable(),
  removed: z.int().nullable(),
})
export type GoalFile = z.infer<typeof GoalFileSchema>

/** A round that is over. */
export const GoalRoundSchema = z.object({
  round: z.int().positive(),
  /** What was done, in the words of the agent who started it. */
  words: z.string(),
  /** Files that the goal had changed by then. */
  files: z.int().nonnegative(),
  startedAt: z.iso.datetime(),
  endedAt: z.iso.datetime().nullable(),
})
export type GoalRound = z.infer<typeof GoalRoundSchema>

export const GoalWorkSchema = z.object({
  id: z.string(),
  /** Whether the agent who starts has turns without an end; without, each stops after the time of any turn. */
  long: z.boolean(),
  /** Of a turn that has an end. */
  turnMinutes: z.int().positive(),
  /** Its own copy of the project. Null: there is none, and each agent works in its own folder. */
  copy: z.object({ branch: z.string(), note: z.string().nullable() }).nullable(),
  files: z.array(GoalFileSchema),
  /** Files that aren't listed. */
  filesLeft: z.int().nonnegative(),
  rounds: z.array(GoalRoundSchema),
  /** What happens at this moment. `checks`: Score itself runs the commands. Null: nothing. */
  now: z
    .discriminatedUnion('kind', [
      z.object({ kind: z.literal('checks') }),
      z.object({
        kind: z.literal('agent'),
        agentId: AgentIdSchema,
        name: z.string(),
        /** What its program tells of itself is read by it. Null: it hasn't started yet. */
        runId: z.string().nullable(),
      }),
    ])
    .nullable(),
  /** The chat in which the agents work. Null: nothing has started. */
  chat: z.object({ roomId: z.string(), jobId: z.string() }).nullable(),
  /** Messages of the person that the next step reads. */
  unread: z.int().nonnegative(),
})
export type GoalWork = z.infer<typeof GoalWorkSchema>
export const GoalWorkResponseSchema = z.object({ asOfSeq: z.int().nonnegative(), work: GoalWorkSchema }) // prettier-ignore
export type GoalWorkResponse = z.infer<typeof GoalWorkResponseSchema>

/** Where it would work, before Start. */
export const GoalPlaceResponseSchema = z.object({
  /** Sentences for the person: such as unsaved files, which the copy doesn't have. */
  notes: z.array(z.string()),
  /** Files that the copy won't have and that can be brought along. */
  leftOut: z.array(z.string()),
  leftOutMore: z.boolean(),
})
export type GoalPlaceResponse = z.infer<typeof GoalPlaceResponseSchema>
