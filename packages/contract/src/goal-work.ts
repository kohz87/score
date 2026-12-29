import { z } from 'zod'
import { CodingQuotaSchema } from './coding.ts'
import { GitCommitIdSchema } from './code.ts'
import { ApiPriceSchema } from './reports-coding.ts'
import { AgentIdSchema } from './types.ts'

// What works on a goal, for whoever shows it (decision 241; contract section 34). The card itself is in `goals.ts`.

export const GoalFileSchema = z.object({
  path: z.string(),
  /** Null: not a text. */
  added: z.int().nullable(),
  removed: z.int().nullable(),
})
export type GoalFile = z.infer<typeof GoalFileSchema>

/** A file of the goal whose name was once brought along into a copy of the project, for another goal. */
export const GoalNamedFileSchema = z.object({
  path: z.string(),
  /** False: its text was brought along as well, or it is this goal’s own such file. Then it never goes into a commit. */
  canSave: z.boolean(),
})
export type GoalNamedFile = z.infer<typeof GoalNamedFileSchema>
/** The person says that it is another file. */
export const GoalSaveFileSchema = z.strictObject({ path: z.string().min(1).max(4096) })
export type GoalSaveFile = z.infer<typeof GoalSaveFileSchema>

/** A round that is over. */
export const GoalRoundSchema = z.object({
  round: z.int().positive(),
  /** What was done, in the words of the agent who started it. */
  words: z.string(),
  /** Files that the goal had changed by then. */
  files: z.int().nonnegative(),
  startedAt: z.iso.datetime(),
  endedAt: z.iso.datetime().nullable(),
  /** What its commit left out, as in the work itself. */
  notSaved: z.array(GoalNamedFileSchema).default([]),
})
export type GoalRound = z.infer<typeof GoalRoundSchema>

export const GoalUseSchema = z.object({
  /** Read and written, of the coding agents: they work on a plan, so this is a gauge and no cost. */
  tokens: z.int().nonnegative(),
  /** What those would have cost at API prices. */
  price: ApiPriceSchema,
  /** What Score's own agents cost; null: none of them worked, or it isn't known. */
  spentUsd: z.number().nonnegative().nullable(),
  /** The newest reading of each plan that the agents on the list work on. */
  limits: z.array(CodingQuotaSchema),
})
export type GoalUse = z.infer<typeof GoalUseSchema>

/** What an agent saw to be wrong in the goal's app (decision 251), with a picture that Score took. */
export const GoalFindingSchema = z.object({
  n: z.int().positive(),
  round: z.int().positive(),
  /** Name of the agent who saw it. */
  by: z.string(),
  title: z.string(),
  severity: z.enum(['high', 'medium', 'low']),
  steps: z.string(),
  shouldBe: z.string(),
  /** Its path in the app. */
  page: z.string(),
  width: z.int(),
  height: z.int(),
  picture: z.string(),
  /** `changed`: files were changed since, and nobody has looked again. `fixed`: only after a second look. */
  state: z.enum(['open', 'changed', 'fixed']),
  /** The last look after the first. */
  seen: z.object({ picture: z.string(), round: z.int().positive(), by: z.string() }).nullable(),
  createdAt: z.iso.datetime(),
})
export type GoalFinding = z.infer<typeof GoalFindingSchema>

const DOING = [
  z.object({
    kind: z.literal('packages'),
    done: z.int().nonnegative(),
    total: z.int().nonnegative(),
  }),
  z.object({ kind: z.literal('prepare'), command: z.string() }),
] as const
/** What Score itself does to get the copy ready. */
export const GoalDoingSchema = z.discriminatedUnion('kind', DOING)
export type GoalDoing = z.infer<typeof GoalDoingSchema>

export const GoalWorkSchema = z.object({
  id: z.string(),
  /** Whether the agent who starts has turns without an end; without, each stops after the time of any turn. */
  long: z.boolean(),
  /** Of a turn that has an end. */
  turnMinutes: z.int().positive(),
  /** Its own copy of the project. Null: there is none, and each agent works in its own folder. */
  copy: z
    .object({
      branch: z.string(),
      note: z.string().nullable(),
      /** The branch of the project that the person merged it into. */
      mergedInto: z.string().nullable(),
      /** A commit on its branch has a file that was only brought along. `done`: the chat's next goal gets a new copy. */
      startClean: z.enum(['offered', 'done']).nullable().default(null),
      /** Sentences: what became of the installed packages, and which command to prepare it failed. */
      ready: z.array(z.string()).default([]),
    })
    .nullable(),
  files: z.array(GoalFileSchema),
  /** Files that aren't listed. */
  filesLeft: z.int().nonnegative(),
  rounds: z.array(GoalRoundSchema),
  /**
   * What happens at this moment. `checks`: Score itself runs the commands of "Done when"; `prepare`: this one, which prepares the copy.
   * `packages`: it copies the installed ones, in bytes. Null: nothing.
   */
  now: z
    .discriminatedUnion('kind', [
      z.object({ kind: z.literal('checks') }),
      ...DOING,
      z.object({
        kind: z.literal('agent'),
        agentId: AgentIdSchema,
        name: z.string(),
        /** What its program tells of itself is read by it. Null: it hasn't started yet. */
        runId: z.string().nullable(),
        /** It stands still until the person answers a request. A long turn can work on beside an open one. */
        waits: z.boolean().optional(),
      }),
    ])
    .nullable(),
  /** A plan's limit is used up and resets then. While the goal runs, its next step waits for that. */
  waitsUntil: z.iso.datetime().nullable(),
  /** Its next step waits a minute, as Score started many programs. */
  waitsShort: z.boolean().default(false),
  /** Its next step waits until the computer has enough free memory for the app; the sentence says how much. Null: it doesn't. */
  waitsMemory: z.string().nullable().default(null),
  /** The chat in which the agents work. Null: nothing has started. */
  chat: z.object({ roomId: z.string(), jobId: z.string() }).nullable(),
  /** Messages of the person that the next step reads. */
  unread: z.int().nonnegative(),
  /** Which ones they are. */
  unreadIds: z.array(z.string()).optional(),
  /** Worktrees of sub-agents with work that isn't on the goal's branch: folders in its copy. */
  leftBehind: z.array(z.string()).default([]),
  /** Files that Score’s commits leave out for their name. */
  notSaved: z.array(GoalNamedFileSchema).default([]),
  /** Such files that are in a commit of an agent: the goal can’t be merged with them. */
  held: z.array(GoalNamedFileSchema).default([]),
  /** What its steps have used so far. Null: no program has said yet. */
  use: GoalUseSchema.nullable().default(null),
  findings: z.array(GoalFindingSchema).default([]),
  /**
   * What the agent who starts answered last, whole, without its words for Score. Only once the goal has ended; null: it never
   * answered. `round`: in which one.
   */
  answer: z.object({ text: z.string(), round: z.int().positive() }).nullable().optional(),
  /** The copy's app, that Score runs while an agent looks at it. Null: no agent of the goal has a screen. */
  app: z.enum(['running', 'stopped']).nullable().default(null),
})
export type GoalWork = z.infer<typeof GoalWorkSchema>
export const GoalWorkResponseSchema = z.object({ asOfSeq: z.int().nonnegative(), work: GoalWorkSchema }) // prettier-ignore
export type GoalWorkResponse = z.infer<typeof GoalWorkResponseSchema>

/** Where it would work, before Start. */
export const GoalPlaceResponseSchema = z.object({
  /** Sentences for the person: such as unsaved files, which the copy doesn't have. */
  notes: z.array(z.string()),
  /** Files that the copy won't have and that can be brought along: names in the project, and whole paths of those above it. */
  leftOut: z.array(z.string()),
  leftOutMore: z.boolean(),
  /** Such files too, but Score can't rule out that a key is in them: each needs a tick of its own (`bringWithKeys`). */
  mayHoldKeys: z.array(z.string()).default([]),
})
export type GoalPlaceResponse = z.infer<typeof GoalPlaceResponseSchema>

/** What would be lost with the copy that “Start clean” put aside, as the person is told it; null: nothing. */
export const GoalOldCopySchema = z.strictObject({ lost: z.string().max(2000).nullable() })
export type GoalOldCopy = z.infer<typeof GoalOldCopySchema>

/** Whether the goal's project has a remote; without one there is nothing to push to. */
export const GoalRemoteSchema = z.object({ remote: z.boolean() })
export type GoalRemote = z.infer<typeof GoalRemoteSchema>

/** What a merge would do, as the person saw it: the branch the project is on, its newest commit, and that of the goal's branch. */
export const GoalMergeSeenSchema = z.strictObject({
  into: z.string().min(1).max(200),
  head: GitCommitIdSchema,
  tip: GitCommitIdSchema,
})
export type GoalMergeSeen = z.infer<typeof GoalMergeSeenSchema>
