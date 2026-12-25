import { z } from 'zod'
import { AgentIdSchema } from './types.ts'

// Home: the main agent and its one ongoing chat (RT.U5-1; contract section 31).

/** The main agent and its chat: the first thread of its own Direct chat. */
export const MainAgentSchema = z.object({
  agentId: AgentIdSchema,
  roomId: z.string(),
  jobId: z.string(),
})
export type MainAgent = z.infer<typeof MainAgentSchema>

/** Null: none. */
export const PutMainAgentRequestSchema = z.strictObject({ agentId: AgentIdSchema.nullable() })
export type PutMainAgentRequest = z.infer<typeof PutMainAgentRequestSchema>

/** Work that the main agent gave to somebody in this chat. The task itself says how it stands. */
export const PassedWorkSchema = z.object({
  taskId: z.string(),
  /** The reply of the main agent that gave it. */
  messageId: z.string(),
  /** It didn't start by itself, the person starts it: words of the web or of strangers had reached the chat, or their rule says so. */
  held: z.boolean(),
  /** `held` because of the person's rule for giving work out, not because of such words. */
  byRule: z.boolean(),
})
export type PassedWork = z.infer<typeof PassedWorkSchema>

export const HomeAnswerStateSchema = z.enum(['waiting', 'working', 'answered', 'failed'])
/** What the person wrote from Home to another agent. It stands in that agent's own Direct chat; Home shows it too. */
export const HomeSentSchema = z.object({
  messageId: z.string(),
  agentId: AgentIdSchema,
  roomId: z.string(),
  text: z.string(),
  at: z.iso.datetime(),
  state: HomeAnswerStateSchema,
  /** The words of the answer once it is there. */
  answer: z.string().nullable(),
})
export type HomeSent = z.infer<typeof HomeSentSchema>

export const HomeResponseSchema = z.object({
  asOfSeq: z.int().nonnegative(),
  main: MainAgentSchema.nullable(),
  /** RT.U5-6: the main agent's chat holds words from outside, and since when. Null: it is clean. */
  outside: z
    .object({ source: z.enum(['strangers', 'web']), at: z.iso.datetime() })
    .nullable()
    .optional(),
  /** The agents that can be the main agent: those that Score itself runs. */
  candidates: z.array(AgentIdSchema),
  /** Of the main agent's chat, oldest first; the newest 200. */
  passed: z.array(PassedWorkSchema),
  /** Oldest first; the newest 50. */
  sent: z.array(HomeSentSchema),
})
export type HomeResponse = z.infer<typeof HomeResponseSchema>

/** Something of Home changed; whoever shows it reads it again. */
export const HomeChangedSchema = z.strictObject({ main: AgentIdSchema.nullable() })
