import { z } from 'zod'
import { BoardAuthorSchema } from './boards.ts'
import { FolderRefSchema } from './code-about.ts'
import { oneLine, storable } from './texts.ts'
import { AgentIdSchema } from './types.ts'

// Contract section 30 (RT.U4): Code. A person reads, changes and commits the files an agent works on. The folder is written by
// agents, so names, commit texts, addresses and output are the agents' words here: shown as plain text, never trusted.

export const CODE_LINE_MAX_BYTES = 8 * 1024
export const CODE_OUTPUT_MAX_BYTES = 256 * 1024
export const CODE_DIFF_MAX_BYTES = 400 * 1024
export const CODE_LOG_MAX = 50
export const CODE_PATHS_MAX = 5_000
export const CODE_COMMENT_MAX = 4_000
/** Beside each sentence that sends a person to their own terminal, when the repository's settings or hooks name programs. */
export const CODE_OWN_PROGRAMS =
  'This repository can start programs of its own. Look at .git/config and .git/hooks before you use Git here.'
export const CODE_ASK_OPEN_MS = 10 * 60_000

const bytes = (text: string) => new TextEncoder().encode(text).length
const at = z.iso.datetime()
const count = z.int().nonnegative()
const sentence = z.string().min(1)
/** Made by Score. No text, path or address fits in, for the events carry it. */
const id = z.string().regex(/^[A-Za-z0-9_-]{1,100}$/)
const path = z.string().min(1).max(4096)
/** Of a request: what a database gives back as it was sent. */
const sentPath = path.refine((value) => storable(value) === value, 'This path can’t be read.')

const yesOrWhy = <Yes extends string, No extends string>(yes: Yes, no: readonly [No, ...No[]]) =>
  z.discriminatedUnion('state', [
    z.object({ state: z.literal(yes), reason: z.null() }),
    z.object({ state: z.enum(no), reason: sentence }),
  ])
export const CodeFolderSchema = z.object({
  ref: FolderRefSchema,
  name: z.string().min(1),
  /** Its real path. A page sends it back as `?root=`, so that nothing is done in another folder. Null: it can't be opened. */
  root: z.string().min(1).nullable(),
  /** `linked`: `.git` is a file or a link. `refused`: there is one, and Score doesn't open it. */
  git: yesOrWhy('ok', ['none', 'linked', 'refused']),
  /** `off`: files, editor and comments work; Git, terminal and push don't. */
  box: yesOrWhy('ready', ['off']),
  writable: z.boolean(),
})
export type CodeFolder = z.infer<typeof CodeFolderSchema>
export const CodeFolderListSchema = z.object({ folders: z.array(CodeFolderSchema) })
export type CodeFolderList = z.infer<typeof CodeFolderListSchema>

export const GitCommitIdSchema = z.string().regex(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/)
/** Of a request. Git's own rules for names are the server's to check. */
export const GitBranchNameSchema = z
  .string()
  .min(1)
  .max(200)
  .regex(/^[^-\s\p{Cc}][^\s\p{Cc}]*$/u)

/** What stood at a path when the person saw it. Nobody reads it; a write with another one by now is `409 conflict`. */
const entry = z.string().min(1).max(500)
export const GitChangeSchema = z.object({
  path,
  /** Of a renamed or copied file: its old path. */
  from: path.optional(),
  kind: z.enum(['added', 'changed', 'removed', 'renamed', 'copied', 'type', 'conflict']),
  /** Both, when it was changed again after staging. */
  staged: z.boolean(),
  unstaged: z.boolean(),
  binary: z.boolean(),
  /** Never followed. */
  submodule: z.boolean(),
  entry,
})
export type GitChange = z.infer<typeof GitChangeSchema>
export const GitLogEntrySchema = z.object({
  id: GitCommitIdSchema,
  subject: z.string(),
  author: z.string(),
  at,
})
export type GitLogEntry = z.infer<typeof GitLogEntrySchema>
export const GitRemoteSchema = z.object({ name: z.string().min(1), address: z.string().min(1) })
export type GitRemote = z.infer<typeof GitRemoteSchema>
/** `GET …/git`, and the answer to every write. */
export const GitStateSchema = z.object({
  /** Null: no branch, a commit is checked out by itself. */
  branch: z.string().min(1).nullable(),
  branches: z.array(z.string().min(1)),
  /** Null: nothing was committed yet. */
  head: GitCommitIdSchema.nullable(),
  /** Against `<remote>/<branch>` as the folder knows it, the place Push and Pull use, whatever the branch follows; 0 without it. */
  ahead: count,
  behind: count,
  /** False: the folder doesn't know this branch at `remote`, so nobody knows how many commits it doesn't have. */
  atRemote: z.boolean(),
  /** The address as the folder says it: it proves nothing, and the ask of a push shows the real one. */
  remote: GitRemoteSchema.nullable(),
  changes: z.array(GitChangeSchema).max(CODE_PATHS_MAX),
  /** Changed files that aren't in `changes`: over the limit, or with a name that can't be shown. */
  notShown: count,
  /** The folder has checks (hooks) that don't run here. */
  hooks: z.boolean(),
  /** Its settings name programs, or other files of settings: Git outside the box would start them. Only names were looked at. */
  programs: z.boolean(),
  log: z.array(GitLogEntrySchema).max(CODE_LOG_MAX),
})
export type GitState = z.infer<typeof GitStateSchema>
/** `GET …/git/diff?path=&staged=`. */
export const GitDiffSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('text'), path, staged: z.boolean(), diff: z.string() }),
  z.object({ kind: z.enum(['binary', 'too_large', 'submodule']), path, staged: z.boolean() }),
])
export type GitDiff = z.infer<typeof GitDiffSchema>

const seen = {
  /** `GitState.head`, as the person saw it. */
  head: GitCommitIdSchema.nullable(),
}
const files = z
  .array(z.strictObject({ path: sentPath, entry }))
  .min(1)
  .max(CODE_PATHS_MAX)
/** `POST …/git/stage`, `unstage` and `discard`. */
export const GitFilesRequestSchema = z.strictObject({ ...seen, files })
export type GitFilesRequest = z.infer<typeof GitFilesRequestSchema>
/** `undo`: for `POST …/git/undo`, until that time. */
export const GitDiscardedSchema = z.object({
  git: GitStateSchema,
  undo: z.object({ id, until: at }),
})
export type GitDiscarded = z.infer<typeof GitDiscardedSchema>
/** `GET …/git/discarded`: what can still be had back, the newest first. `path`: the first of `count` files. */
export const GitDiscardedListSchema = z.object({
  discarded: z.array(z.object({ id, until: at, path, count: z.int().positive() })),
})
export type GitDiscardedList = z.infer<typeof GitDiscardedListSchema>
export const GitUndoRequestSchema = z.strictObject({ id })
export type GitUndoRequest = z.infer<typeof GitUndoRequestSchema>
/** `files`: the staged ones the person saw, all of them. */
export const GitCommitRequestSchema = z.strictObject({
  ...seen,
  files,
  message: z.string().overwrite(storable).max(20_000).regex(/\S/),
})
export type GitCommitRequest = z.infer<typeof GitCommitRequestSchema>
export const GitCommittedSchema = z.object({ id: GitCommitIdSchema, git: GitStateSchema })
export type GitCommitted = z.infer<typeof GitCommittedSchema>
export const GitSwitchRequestSchema = z.strictObject({
  ...seen,
  branch: GitBranchNameSchema,
  /** A new one, from here. */
  create: z.boolean(),
})
export type GitSwitchRequest = z.infer<typeof GitSwitchRequestSchema>
/** `POST …/git/push` and `pull`: they make an ask. */
export const GitRemoteRequestSchema = z.strictObject({ ...seen, branch: GitBranchNameSchema })
export type GitRemoteRequest = z.infer<typeof GitRemoteRequestSchema>

const authorPart = z
  .string()
  .overwrite(oneLine)
  .trim()
  .min(1)
  .max(200)
  .regex(/^[^<>]*$/)
/** Whose name stands on commits made in Code. */
export const CodeAuthorSchema = z.strictObject({
  name: authorPart,
  email: authorPart.regex(/^\S+@\S+$/),
})
export type CodeAuthor = z.infer<typeof CodeAuthorSchema>
export const CodeAuthorAnswerSchema = z.object({ author: CodeAuthorSchema.nullable() })
export type CodeAuthorAnswer = z.infer<typeof CodeAuthorAnswerSchema>

export const CodeCommandRequestSchema = z.strictObject({
  line: z
    .string()
    .regex(/\S/)
    .refine((line) => !/[\n\r\0]/.test(line) && line.isWellFormed(), 'One line at a time.')
    .refine((line) => bytes(line) <= CODE_LINE_MAX_BYTES, 'This line is too long.'),
})
export type CodeCommandRequest = z.infer<typeof CodeCommandRequestSchema>
/** `lost`: Score stopped while it ran, so it may have done part of its work. */
export const CodeCommandStateSchema = z.enum(['asking', 'running', 'ended', 'refused', 'lost'])
export const CodeCommandSchema = z.object({
  id,
  folder: FolderRefSchema,
  command: z.string().min(1),
  state: CodeCommandStateSchema,
  /** Null while it hasn't ended, and when it was stopped or reached its time limit. */
  code: z.int().nullable(),
  output: z.string(),
  /** There was more output than was kept. */
  cut: z.boolean(),
  /** A sentence: why it didn't run, or didn't end by itself. */
  note: sentence.nullable(),
  /** The ask it waits for, or ran on. */
  askId: id.nullable(),
  at,
  endedAt: at.nullable(),
})
export type CodeCommand = z.infer<typeof CodeCommandSchema>
/** The oldest first, the last 50. */
export const CodeCommandListSchema = z.object({ commands: z.array(CodeCommandSchema).max(50) })
export type CodeCommandList = z.infer<typeof CodeCommandListSchema>

const remoteCard = {
  /** Where it really goes. */
  address: z.string().min(1),
  /** Of a push: this folder was never pushed there with a person's yes. Of a pull: neither pushed nor pulled. */
  addressIsNew: z.boolean(),
  branch: z.string().min(1),
}
/** All that the person decides on, and nothing beside it: the digest covers it whole. */
export const PushCardSchema = z.strictObject({
  ...remoteCard,
  /** All of them, the newest first. */
  commits: z.array(z.strictObject({ id: GitCommitIdSchema, subject: z.string() })).min(1),
  files: count,
  /** Where the new commits may hold a key. Never the text itself. */
  keys: z.array(z.strictObject({ path, line: z.int().positive().nullable() })),
  /** False: there was too much to search all of it. */
  searchedAll: z.boolean(),
  /** Large files (LFS) don't go with it. */
  largeFiles: z.boolean(),
  /** Score has seen no commit of this address yet, so those it has already are listed too. */
  unseen: z.boolean().default(false),
  /** And a Pull of this branch would tell them apart. */
  pullFirst: z.boolean().default(false),
  /** With `largeFiles`, which need the person's own terminal: the repository can start programs there. */
  ownPrograms: z.boolean().default(false),
})
export type PushCard = z.infer<typeof PushCardSchema>
export const PullCardSchema = z.strictObject(remoteCard)
export type PullCard = z.infer<typeof PullCardSchema>
export const CommandCardSchema = z.strictObject({
  /** The whole of it, with control characters written out. */
  command: z.string().min(1),
  /** What is risky about it, in sentences. */
  reasons: z.array(sentence).min(1),
})
export type CommandCard = z.infer<typeof CommandCardSchema>

export const CodeAskKindSchema = z.enum(['push', 'pull', 'command'])
export const CodeAskStateSchema = z.enum(['open', 'allowed', 'refused', 'expired', 'used'])
export const CodeDigestSchema = z.string().regex(/^[0-9a-f]{64}$/)
const ask = {
  id,
  folder: FolderRefSchema,
  /** Over the kind, the folder and the whole card. */
  digest: CodeDigestSchema,
  state: CodeAskStateSchema,
  at,
  expiresAt: at,
  /** How the push or pull ended, in Git's words, cleaned. `unknown`: look at the remote first. Null while it isn't over. */
  result: z.object({ state: z.enum(['ok', 'failed', 'unknown']), text: z.string() }).nullable(),
}
export const CodeAskSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('push'), ...ask, card: PushCardSchema }),
  z.object({ kind: z.literal('pull'), ...ask, card: PullCardSchema }),
  z.object({ kind: z.literal('command'), ...ask, card: CommandCardSchema }),
])
export type CodeAsk = z.infer<typeof CodeAskSchema>
export const CodeAskListSchema = z.object({ asks: z.array(CodeAskSchema) })
export type CodeAskList = z.infer<typeof CodeAskListSchema>
/** `allow` is for once. `digest`: of the card that was on the screen. */
export const CodeAskAnswerSchema = z.strictObject({
  choice: z.enum(['allow', 'refuse']),
  digest: CodeDigestSchema,
})
export type CodeAskAnswer = z.infer<typeof CodeAskAnswerSchema>

export const CodeCommentSchema = z.object({
  id,
  folder: FolderRefSchema,
  path,
  /** Where it stands now, or, when it is `gone`, where it stood. */
  line: z.int().positive(),
  /** The line's text when the comment was written. */
  lineText: z.string(),
  place: z.enum(['here', 'moved', 'gone']),
  by: BoardAuthorSchema,
  text: z.string().min(1),
  at,
  answerTo: id.nullable(),
  /** A finding of this review. */
  reviewId: id.nullable(),
  resolvedAt: at.nullable(),
  /** The message that took it to an agent, or that its answer is from. Null: a note, only for the person. */
  sent: z
    .object({ agentId: AgentIdSchema, roomId: z.string().min(1), messageId: z.string().min(1) })
    .nullable(),
})
export type CodeComment = z.infer<typeof CodeCommentSchema>
export const CodeCommentListSchema = z.object({ comments: z.array(CodeCommentSchema) })
export type CodeCommentList = z.infer<typeof CodeCommentListSchema>
export const CodeCommentRequestSchema = z.strictObject({
  path: sentPath,
  line: z.int().positive(),
  /** As the person saw it: another text there by now is `409 conflict`. */
  lineText: z.string().max(20_000),
  text: z.string().overwrite(storable).max(CODE_COMMENT_MAX).regex(/\S/),
  /** Null: a note, only for the person. */
  sendTo: AgentIdSchema.nullable(),
})
export type CodeCommentRequest = z.infer<typeof CodeCommentRequestSchema>
/** One of the two: done or not done, or a note that goes to an agent after all. */
export const CodeCommentPatchSchema = z.union([
  z.strictObject({ resolved: z.boolean() }),
  z.strictObject({ sendTo: AgentIdSchema }),
])
export type CodeCommentPatch = z.infer<typeof CodeCommentPatchSchema>

/** `GET …/agents`: whom the person can ask in this folder. One that can't open it isn't in the list. */
export const CodeFolderAgentsSchema = z.object({
  agents: z.array(
    z.object({
      agentId: AgentIdSchema,
      /** `read`: it is allowed to read here, not to change. */
      can: z.enum(['write', 'read']),
    }),
  ),
})
export type CodeFolderAgents = z.infer<typeof CodeFolderAgentsSchema>

/** Agents that change a file of this folder right now. `line`: of the last change; null when it isn't known. */
export const CodePresenceSchema = z.object({
  agents: z.array(
    z.object({ agentId: AgentIdSchema, path, line: z.int().positive().nullable(), at }),
  ),
})
export type CodePresence = z.infer<typeof CodePresenceSchema>

/** `GET /api/code/messages/:id/changes`: what the run of an agent's message changed in files. */
export const CodeRunChangesSchema = z.object({
  /** Where "Open in Code" leads; null when the folder can't be opened. */
  folder: FolderRefSchema.nullable(),
  /** How many files; `files` has the first hundred. */
  count,
  files: z
    .array(
      z.object({
        path,
        /** False: it lies outside the folder, so Code can't open it. */
        inside: z.boolean(),
        /** The first lines of its diff, each with its ` `, `+` or `-`. The answer to a `POST` leaves them out: it is stored. */
        lines: z.array(z.string()),
        more: z.boolean(),
        /** How many `+` and `-` lines its whole diff (`…/changes/file`) has; null when nobody recorded them. */
        added: count.nullable(),
        removed: count.nullable(),
      }),
    )
    .max(100),
  /**
   * `stands`: every file is what the run left, and can be undone. `undone`: that was done, and can be brought back. `changed`:
   * somebody changed one since. `unknown`: what was there before wasn't recorded.
   */
  state: z.enum(['stands', 'undone', 'changed', 'unknown']),
  /** Why it is `unknown`, in a sentence; null otherwise. */
  reason: sentence.nullable(),
  /** The run also ran commands: what those changed isn't among `files`. */
  commands: z.boolean(),
})
export type CodeRunChanges = z.infer<typeof CodeRunChangesSchema>
/** `GET /api/code/messages/:id/changes/file?path=`: all that the run changed in one of them. */
export const CodeRunDiffSchema = z.object({
  path,
  /** From the text before the run to the one it left; with a `why`, the recorded steps, one unified diff after the other. */
  diff: z.string(),
  /** Why it isn't compared with the text before, in a sentence; null: it is. */
  why: sentence.nullable(),
})
export type CodeRunDiff = z.infer<typeof CodeRunDiffSchema>
/** `POST` to the same address: `409 conflict` when a file isn't what the run, or the undoing, left. */
export const CodeRunChangesRequestSchema = z.strictObject({ to: z.enum(['undone', 'stands']) })
export type CodeRunChangesRequest = z.infer<typeof CodeRunChangesRequestSchema>
/** Where a file lies that a run changed: the folder it worked in, and the path in it. */
export const CodeRunFileSchema = z.object({ folder: FolderRefSchema, path })
export type CodeRunFile = z.infer<typeof CodeRunFileSchema>

export const CodeReviewRequestSchema = z.strictObject({
  branch: GitBranchNameSchema,
  base: GitBranchNameSchema,
  /** The branch's newest commit, as the person saw it. */
  commitId: GitCommitIdSchema,
  reviewer: AgentIdSchema,
})
export type CodeReviewRequest = z.infer<typeof CodeReviewRequestSchema>
export const CodeReviewSchema = z.object({
  id,
  folder: FolderRefSchema,
  branch: z.string().min(1),
  base: z.string().min(1),
  commitId: GitCommitIdSchema,
  reviewer: AgentIdSchema,
  state: z.enum(['asked', 'reading', 'answered', 'failed']),
  roomId: z.string().min(1).nullable(),
  messageId: z.string().min(1).nullable(),
  at,
})
export type CodeReview = z.infer<typeof CodeReviewSchema>
/** The newest first. */
export const CodeReviewListSchema = z.object({ reviews: z.array(CodeReviewSchema) })
export type CodeReviewList = z.infer<typeof CodeReviewListSchema>

/**
 * `GET …/commands/:id?after=`: a command from there on. `from`: how many characters of its output come before `piece`, which is
 * `after`, or 0 when there aren't that many: then the browser begins anew.
 */
export const CodeCommandRestSchema = z.object({
  id,
  folder: FolderRefSchema,
  state: CodeCommandStateSchema,
  code: z.int().nullable(),
  from: count,
  piece: z.string(),
  cut: z.boolean(),
  note: sentence.nullable(),
  endedAt: at.nullable(),
})
export type CodeCommandRest = z.infer<typeof CodeCommandRestSchema>

// The stream isn't kept from a browser of this computer that isn't paired. So the events of Code say which thing changed, and
// nothing about it: the page asks for the rest over the guarded routes.
const changedIn = { folder: FolderRefSchema }
/** `code.command.updated`, `code.ask.updated` and `line-comment.upserted`: whose id it is, and the folder. */
export const CodeThingChangedSchema = z.strictObject({ id, ...changedIn })
export type CodeThingChanged = z.infer<typeof CodeThingChangedSchema>
/** `code.folder.changed`: files, Git or reviews. */
export const CodeFolderChangedSchema = z.strictObject(changedIn)
export type CodeFolderChanged = z.infer<typeof CodeFolderChangedSchema>
