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
      /** With `done`: a later goal of the chat has another folder, and so a copy of its own. */
      replaced: z.boolean().default(false),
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
  /** Its next step waits until the computer has enough free memory, or disk space, for the app; the sentence says how much. Null: it doesn't. */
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
   * answered. `round`: in which one. `agentId` and `messageId`: whose message it was, for the pictures it names.
   */
  answer: z
    .object({
      ...{ text: z.string(), round: z.int().positive() },
      ...{ agentId: z.string().optional(), messageId: z.string().optional() },
    })
    .nullable()
    .optional(),
  /** The copy's app, that Score runs while an agent looks at it. Null: no agent of the goal has a screen. */
  app: z.enum(['running', 'stopped']).nullable().default(null),
})
export type GoalWork = z.infer<typeof GoalWorkSchema>
export const GoalWorkResponseSchema = z.object({ asOfSeq: z.int().nonnegative(), work: GoalWorkSchema }) // prettier-ignore
export type GoalWorkResponse = z.infer<typeof GoalWorkResponseSchema>

/**
 * Whether the folder has the Git that a goal's copy needs (decision 258). `made`: Score made the folder, so it is there already.
 * `none`: there is none. `empty`: nothing was ever saved in it. The person can set up both; `cant`: not here, for this reason.
 */
export const GoalGitSchema = z.discriminatedUnion('state', [
  z.strictObject({ state: z.enum(['ready', 'made', 'none', 'empty']) }),
  z.strictObject({ state: z.literal('cant'), why: z.string() }),
])
export type GoalGit = z.infer<typeof GoalGitSchema>
export const GoalGitOutSchema = z.strictObject({
  /** Its path in the folder, or, of several that are alike, their name. */
  name: z.string(),
  count: z.int().positive(),
  why: z.enum([
    ...(['shape', 'key', 'password', 'packages', 'again', 'ignored', 'large'] as const),
    ...(['link', 'repository', 'name', 'unread'] as const),
  ]),
  /** Whether the person may have it saved all the same, and whether they did. */
  canSave: z.boolean(),
  isSaved: z.boolean(),
  /** Another ignore list of the folder lets it in again, so a later save could take it. */
  isLoose: z.boolean(),
})
export type GoalGitOut = z.infer<typeof GoalGitOutSchema>
/** What the first version of a folder would have, for the person to look at. */
export const GoalGitLookSchema = z.strictObject({
  /** Its path as a person writes it. */
  folder: z.string(),
  /** Every file that would be saved, in order. */
  names: z.array(z.string()),
  /** What only looks as if it held a key or password. It is saved, unless the person left it out (`isOut`). */
  maybe: z.array(
    z.strictObject({
      ...{ name: z.string(), why: z.enum(['key', 'password']) },
      ...{ isOut: z.boolean(), isLoose: z.boolean() },
    }),
  ),
  /** What stays out by itself. What the person has saved all the same is still in it. */
  out: z.array(GoalGitOutSchema),
  outMore: z.int().nonnegative(),
  /** The `.gitignore` that says what stays out: made, added to, or left as it is. */
  list: z.enum(['new', 'more', 'same']),
  /** False: Score couldn't tell what the person's own ignore list for all projects says. */
  isSure: z.boolean(),
  /** Of exactly this state of the folder. */
  seen: z.string().regex(/^[0-9a-f]{64}$/),
})
export type GoalGitLook = z.infer<typeof GoalGitLookSchema>
const PathsSchema = z.array(z.string().min(1).max(4096)).max(5000).default([])
/** What the person decided against the usual, by names out of the look. Any other name has no effect. */
export const GoalGitChoicesSchema = z.strictObject({ save: PathsSchema, leave: PathsSchema })
export type GoalGitChoices = z.infer<typeof GoalGitChoicesSchema>
/** `starts`: the agent whose folder is shown; without it, whoever starts by the card as it is kept. */
export const GoalPlaceQuerySchema = z.object({ starts: z.string().min(1).max(200).optional() })
export const GoalGitLookRequestSchema = GoalGitChoicesSchema.extend(GoalPlaceQuerySchema.shape)
/** `seen`: of the look that was made with these same choices, in the folder of the same agent. */
export const GoalGitSetRequestSchema = GoalGitLookRequestSchema.extend({
  seen: GoalGitLookSchema.shape.seen,
})
/** `changed`: the folder is another one than was shown, and nothing was done. */
export const GoalGitSetSchema = z.discriminatedUnion('state', [
  z.strictObject({
    state: z.literal('set'),
    files: z.int().nonnegative(),
    out: z.int().nonnegative(),
    /** Left out, but Git's own look afterwards says that it wouldn't ignore them, and the window hadn't said so. */
    loose: z.array(z.string()),
  }),
  z.strictObject({ state: z.literal('changed'), look: GoalGitLookSchema }),
])
export type GoalGitSet = z.infer<typeof GoalGitSetSchema>

/** Files by the folder at the top: the first of these, one that is alone there by its whole name, and how many there are of both. */
const PlacesSchema = z.strictObject({
  first: z.array(z.strictObject({ name: z.string().min(1).max(200), count: z.int().positive() })).max(8), // prettier-ignore
  ...{ places: z.int().nonnegative(), files: z.int().nonnegative() },
})
export type GoalPlaces = z.infer<typeof PlacesSchema>

/** Where it would work, before Start. */
export const GoalPlaceResponseSchema = z.object({
  /** Sentences for the person: such as unsaved files, which the copy doesn't have. */
  notes: z.array(z.string()),
  /** Files that the copy won't have and that can be brought along: names in the project, and whole paths of those above it. */
  leftOut: z.array(z.string()),
  leftOutMore: z.boolean(),
  /** Such files too, but Score can't rule out that a key is in them: each needs a tick of its own (`bringWithKeys`). */
  mayHoldKeys: z.array(z.string()).default([]),
  /** All else that isn't in Git, so not in the copy either, such as files with passwords and uploads. It can't come along. */
  stays: PlacesSchema.default({ first: [], places: 0, files: 0 }),
  /** Unless it is `ready` or `made`, the goal can't start, and nothing else is known of the folder. */
  git: GoalGitSchema.default({ state: 'ready' }),
  /** The disk of its copy is too full now to start the app that an agent with a screen looks at. Null: it isn't. */
  lowDisk: z
    .object({ freeGb: z.int().nonnegative(), needsGb: z.int().positive() })
    .nullable()
    .default(null),
})
export type GoalPlaceResponse = z.infer<typeof GoalPlaceResponseSchema>

const CopySeen = z.string().min(1).max(100)
/** What is in the copy that “Start clean” put aside, and what becomes of it on Remove (decision 259). */
export const GoalOldCopySchema = z.strictObject({
  /** What is only there, in sentences, or why nobody can tell; null: Score found nothing. */
  lost: z.string().max(4000).nullable(),
  /** Of the very state that this is said of. Only that may go. */
  seen: CopySeen,
  /** Its files that aren't committed, by the folder at the top; what programs often make comes last. `more`: beside these. */
  kept: z.array(z.strictObject({ name: z.string().min(1).max(200), count: z.int().positive() })).max(9), // prettier-ignore
  more: z.strictObject({ places: z.int().nonnegative(), files: z.int().nonnegative() }),
  /** Folders of packages and caches: the only ones that go at once. */
  goes: z.array(z.string().max(100)).max(40),
  /** The folder where all the rest lies for `days` days; null: the copy is gone already. */
  where: z.string().max(5000).nullable(),
  days: z.int().positive(),
  /** Why it can't be removed; null: it can. */
  stays: z.string().max(6000).nullable(),
})
export type GoalOldCopy = z.infer<typeof GoalOldCopySchema>
export const GoalRemoveCopySchema = GoalOldCopySchema.pick({ seen: true })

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
