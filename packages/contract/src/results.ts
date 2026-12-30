import { z } from 'zod'
import { AgentIdSchema } from './types.ts'
import { WorkFolderSchema } from './work-folder.ts'

// A job's results for the side panel's Work › Results (PLAN 11.2b, docs/briefs/11.2-contract.md; design
// docs/briefs/11.0-bold.md §10). Derived on read from what Score records for the job's runs: changed files, exchange
// outcomes, watch frames and attachments. Each card links to its Workbench tab; nothing here is raw code.

const at = z.iso.datetime()

export const ResultChangeLineSchema = z.object({
  /** Plain words: "Approved by reviewer", or a send-back's first line. */
  text: z.string(),
  by: AgentIdSchema.nullable(),
  /** A reviewer caught something that was then fixed ("reviewer caught this"). */
  caught: z.boolean(),
})

/** A document or workspace file an agent attached in the job (also listed in the Workbench). */
export const ResultDraftSchema = z.object({
  kind: z.literal('draft'),
  id: z.string().min(1),
  agentId: AgentIdSchema,
  title: z.string(),
  target: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('document'), mediaId: z.string().min(1) }),
    /** `folder`: it isn't in the agent's own folder but where the agent worked. */
    z.object({
      kind: z.literal('workspace'),
      path: z.string().min(1),
      folder: WorkFolderSchema.optional(),
    }),
  ]),
  at,
})

export const ResultCardSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('change'),
    id: z.string().min(1),
    title: z.string(),
    authors: z.array(AgentIdSchema),
    /** `in_review`, `sent_back` and `approved` come from the job's latest review. */
    state: z.enum(['working', 'in_review', 'sent_back', 'approved', 'waiting_on_you', 'done']),
    whatChanged: z.array(ResultChangeLineSchema),
    files: z.array(
      z.object({
        path: z.string(),
        added: z.int().nonnegative(),
        removed: z.int().nonnegative(),
        by: z.array(AgentIdSchema),
      }),
    ),
    at,
  }),
  z.object({
    kind: z.literal('preview'),
    id: z.string().min(1),
    agentId: AgentIdSchema,
    url: z.string(),
    title: z.string().nullable(),
    imageUrl: z.string().nullable(),
    /** Its run is still going: the preview may change. */
    live: z.boolean(),
    at,
  }),
  ResultDraftSchema,
])
export type ResultCard = z.infer<typeof ResultCardSchema>

/** `GET /api/jobs/:jobId/results`. `screens`: each agent's newest watch frame in the job (its small live screen). */
export const JobResultsSchema = z.object({
  asOfSeq: z.int().nonnegative(),
  items: z.array(ResultCardSchema),
  screens: z.array(
    z.object({
      agentId: AgentIdSchema,
      seq: z.int().positive(),
      surface: z.enum(['terminal', 'editor', 'browser']),
      caption: z.string(),
      live: z.boolean(),
      at,
    }),
  ),
})
export type JobResults = z.infer<typeof JobResultsSchema>

/** One file of a chat (RT.U1-18): an agent handed it over, or a recorded step wrote it and nobody handed it over. */
export const ChatFileSchema = z.object({
  /** One of its kind within its job. */
  key: z.string().min(1),
  source: z.enum(['handed', 'written']),
  /** Whoever made it. A path below is one of this agent's own folder, or of the one that `target.folder` names. */
  agentId: AgentIdSchema,
  /** The file's name; for a path its last part. */
  name: z.string().min(1),
  target: ResultDraftSchema.shape.target,
  /** The Results draft that opens it; null for a written file, which opens from the agent's folder. */
  draftId: z.string().nullable(),
  /** Known for an upload only; a file in a folder may have changed since (the workspace tree says). */
  size: z.int().nonnegative().nullable(),
  /** Only commands of a Score agent made or changed it (RT.U1-22): Results lists the ones a person would open. */
  fromCommand: z.boolean().default(false),
  /** The last thing that happened to it here: a command removed it. */
  removed: z.boolean().default(false),
  at,
})
export type ChatFile = z.infer<typeof ChatFileSchema>

/** A page an agent typed into the chat as an HTML code block (RT.U1-21): the message and the block's number in it. */
export const ChatPageSchema = z.object({
  messageId: z.string().min(1),
  block: z.int().positive(),
  agentId: AgentIdSchema,
  title: z.string().min(1),
  at,
})
export type ChatPage = z.infer<typeof ChatPageSchema>

export const ChatResultsJobSchema = z.object({
  jobId: z.string().min(1),
  title: z.string(),
  isDefault: z.boolean(),
  /** When an agent last wrote in the job: jobs come in this order, newest first. */
  at,
  /** Newest first. */
  files: z.array(ChatFileSchema),
  /** Newest first, a bounded number. Beside `files`, so that a tab opened before an update still reads the answer. */
  pages: z.array(ChatPageSchema).default([]),
  /** There may be older pages that aren't listed: the job has very many messages with code (RT.U1-24). */
  morePages: z.boolean().default(false),
  /** Older files of a very long job were left out. */
  more: z.boolean(),
  /** Files that steps wrote neither where the agent worked nor in its own folder: counted, never named. */
  outside: z.int().nonnegative(),
  /** There may be files that aren't listed: a command changed very many, or worked in a very large folder (RT.U1-22). */
  cut: z.boolean().default(false),
})
export type ChatResultsJob = z.infer<typeof ChatResultsJobSchema>

/** `GET /api/rooms/:roomId/results`: the files of a chat by job, some jobs at a time. Jobs without a file are left out. */
export const ChatResultsSchema = z.object({
  asOfSeq: z.int().nonnegative(),
  jobs: z.array(ChatResultsJobSchema),
  nextCursor: z.string().nullable(),
})
export type ChatResults = z.infer<typeof ChatResultsSchema>
