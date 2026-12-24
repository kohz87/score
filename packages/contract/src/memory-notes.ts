import { z } from 'zod'
import { AgentIdSchema } from './types.ts'

// Contract §12, "Memory" (RT.U2-13): what an agent remembers is a folder of notes in Knowledge, for the person and that agent.

/** Whether an agent gets a note with every chat, or only its name and reads it with a tool. */
export const MemoryReadsSchema = z.enum(['always', 'needed'])

/** Why a note isn't in the prompt although it should be, or isn't named there. */
export const MemoryProblemSchema = z.enum(['key', 'large', 'unreadable', 'no_room'])

const ChatSchema = z.object({ roomId: z.string(), name: z.string() })

export const MemoryNoteSchema = z.object({
  path: z.string().min(1),
  /** Its place in the agent's folder, without `.md`. */
  name: z.string(),
  reads: MemoryReadsSchema,
  /** Its text stands in every prompt of the agent now. */
  inPrompt: z.boolean(),
  problem: MemoryProblemSchema.nullable(),
  /** Where it was first written, if that was a chat. */
  chat: ChatSchema.nullable(),
})

/** Something the agent wanted to remember, or forget, after it read the web. It is in no prompt. */
export const MemorySuggestionSchema = z.object({
  id: z.string().min(1),
  kind: z.enum(['add', 'forget', 'summary']),
  note: z.string(),
  text: z.string(),
  at: z.string(),
  chat: ChatSchema.nullable(),
})

export const AgentMemorySchema = z.object({
  agentId: AgentIdSchema,
  /** `away`: Knowledge is off or its folder can't be read. Nothing is known then, and nothing is written. */
  state: z.enum(['ready', 'away']),
  /** Who keeps what it remembers. `score`: all of it is in this folder. `program`: its coding program gets the notes for every
   * chat, and keeps something for itself as well. `outside`: Hermes does, and only the summaries of its chats are here. */
  kept: z.enum(['score', 'program', 'outside']),
  /** `Memory/<name>`; null when the agent has none yet. */
  folder: z.string().nullable(),
  /** Characters of the prompt: what the notes for every chat take, and what they may. */
  used: z.int().nonnegative(),
  room: z.int().positive(),
  notes: z.array(MemoryNoteSchema),
  suggestions: z.array(MemorySuggestionSchema),
  /** Facts that wait to be written into notes. */
  waiting: z.int().nonnegative(),
})

export const MemoryAddRequestSchema = z.strictObject({
  text: z
    .string()
    .max(4000)
    .refine((value) => value.trim() !== ''),
  /** The note it goes to; without it "About its work". */
  path: z.string().min(1).max(1024).optional(),
})
export const MemoryAddResponseSchema = z.object({ path: z.string(), etag: z.string() })
export const MemoryAnswerRequestSchema = z.strictObject({ accept: z.boolean() })
export const MemoryReadsRequestSchema = z.strictObject({
  path: z.string().min(1).max(1024),
  reads: MemoryReadsSchema,
})
export const MemoryForgetRequestSchema = z.strictObject({ path: z.string().min(1).max(1024) })
export const MemoryForgetResponseSchema = z.object({
  path: z.string(),
  /** An older copy is still in the Git history of Knowledge. Score tries again by itself. */
  inGit: z.boolean(),
})

/** Whose folder `Memory/<name>` is. `left`: the agent is gone, and only the person has it. */
export const MemoryFolderSchema = z.object({
  path: z.string(),
  agentId: z.string(),
  left: z.boolean(),
})

export type MemoryReads = z.infer<typeof MemoryReadsSchema>
export type MemoryNote = z.infer<typeof MemoryNoteSchema>
export type MemorySuggestion = z.infer<typeof MemorySuggestionSchema>
export type AgentMemory = z.infer<typeof AgentMemorySchema>
export type MemoryFolder = z.infer<typeof MemoryFolderSchema>
