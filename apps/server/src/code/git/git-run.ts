import { randomBytes, randomUUID } from 'node:crypto'
import { inflateRawSync } from 'node:zlib'
import {
  CODE_DIFF_MAX_BYTES,
  CODE_PATHS_MAX,
  type CodeAuthor,
  type FolderRef,
} from '@score/contract'
import { z } from 'zod'
import type { Sandbox } from '../../runtimes/score/tools/sandbox.ts'
import { withKeyedLock } from '../../keyed-lock.ts'
import type { Never } from '../copies/brought.ts'
import type { MADE_AGAIN } from '../git-setup/leave-out.ts'
import { BOX_PROGRAM } from './box-program.ts'
import { gitCommands, TIPS_MAX } from './git-args.ts'
import type { GitRows } from './git-rows.ts'
import { refusalOf } from './refusals.ts'
import { isId } from './refs.ts'

// One question to Git is one start of the box (RT.U4-4). What comes back was made beside programs an agent may have left in the
// folder: it is read as data with limits, and believed no further than that.

export const GIT_TIMEOUT_MS = 30_000
/** Before the box is ended: Git then takes its lock away. */
const GIT_OWN_MS = 25_000
/** A bundle of 500 MB takes longer than a look. */
export const TRANSFER_TIMEOUT_MS = 120_000
const TRANSFER_OWN_MS = 110_000
/** Another Git holds the lock: usually for less than this. */
export const BUSY_MS = 1000
export const TRANSFER_MAX_BYTES = 500 * 1024 * 1024
const ANSWER_MAX_BYTES = 64 * 1024 * 1024

export interface GitFolder {
  ref: FolderRef
  /** The real path. */
  root: string
  key: string
}

interface Seen {
  head: string | null
  files: readonly { path: string; entry: string }[]
}
export type GitAsk =
  | { act: 'state' }
  | { act: 'diff'; path: string; staged: boolean }
  | ({ act: 'stage' | 'unstage' | 'copy' } & Seen)
  | ({ act: 'discard'; body: Buffer } & Seen)
  | ({ act: 'commit'; body: Buffer; author: CodeAuthor } & Seen)
  | { act: 'switch'; head: string | null; branch: string; create: boolean }
  | { act: 'undo'; body: Buffer }
  | { act: 'executable'; paths: readonly string[] }
  | { act: 'programs' }
  | TransferAsk
  | ReviewAsk
  | CopyAsk
  | HomeAsk
  | FirstAsk
/** `transfer.ts`. `name`: of the file; `known`: commits that needn't be in it; `tracking`: the ref that says what the remote has. */
export type TransferAsk =
  | { act: 'pack'; head: string; branch: string; name: string; known: readonly string[] }
  | { act: 'aim'; head: string | null; branch: string }
  | ({ act: 'pull'; branch: string; name: string; packed: boolean; source: string } & Tracked)
  | ({ act: 'pushed'; branch: string; remote: string } & Tracked)
/** `review-git.ts` */
export type ReviewAsk =
  | { act: 'branchTip'; branch: string }
  | { act: 'compare'; base: string; id: string }
  | { act: 'texts'; id: string; paths: readonly string[] }
/** `copies/copy-git.ts`: the first four in a copy, the last three in the project it was made from. */
export type CopyAsk =
  | { act: 'begin'; format: string; main: string; settings: readonly (readonly [string, string])[] }
  | {
      act: 'job'
      main: string
      branch: string
      id: string
      /** What Score itself put on the main branch of the copy last; null: nothing yet. */
      known: string | null
      name: string
      packed: boolean
      /** What is open or unfinished goes on this new branch first; absent: then nothing is begun. */
      aside?: string
    }
  | { act: 'putBack' }
  | { act: 'work'; names?: readonly string[]; freed?: readonly string[] }
  /** `brought`: what came along, by its name in the copy; `again`: names that are surely made again (`git-setup/leave-out.ts`). */
  | { act: 'lost'; brought: readonly { name: string; ids: string[] }[]; again: typeof MADE_AGAIN }
  | { act: 'stays'; but: readonly string[]; again: typeof MADE_AGAIN }
  /** `names`, `ids`: files that are in no commit, and Git's ids of their texts; `freed`: names that may be all the same (`copies/brought.ts`). */
  | ({ act: 'inBranch'; base: string; id: string } & Never)
  /** `body` empty: only looked at. `show`: so many names come back. */
  | ({
      act: 'save'
      branch: string
      base: string
      show: number
      body: Buffer
    } & Never)
  | { act: 'unmerged'; main: string; ids: readonly string[] }
  /** Names of folders. */
  | { act: 'ignored'; names: readonly string[] }
  | { act: 'about'; main: string; remotes: readonly string[]; from: readonly string[] }
/** `copies/bring-home.ts`, in the person's folder. `into` null: only the branch comes in. `body`: the text of a commit that joins both. */
export type HomeAsk = {
  act: 'home'
  branch: string
  id: string
  name: string
  packed: boolean
  into: string | null
  head: string | null
  author: CodeAuthor | undefined
  body: Buffer
}
/**
 * `git-setup/`: the first version. `first` makes it, in a folder of Score's own, or, in a repository that is there, in `at`; `body`: the
 * files as [path, mode, number of its text in `at`/texts] and the message. `firstSet` puts it in its place in the person's folder and
 * looks whether it stands there; `body`: what `first` answered, and the names that stay out.
 */
export interface FirstAsk {
  act: 'first' | 'firstSet'
  isNew: boolean
  at: string
  author: CodeAuthor | undefined
  body: Buffer
}
interface Tracked {
  id: string
  tracking: string
}

/** Why nothing was done, or, for `late` and `failed`, why perhaps only a part. */
const NoSchema = z.enum([
  ...([
    'changed',
    'busy',
    'conflict',
    'submodule',
    'announced',
    'unfinished',
    'unseen',
    'too_many',
    'staged',
  ] as const),
  ...(['author', 'no_branch', 'branch_exists', 'in_the_way', 'elsewhere', 'none'] as const),
  ...(['shallow', 'both_changed', 'pull_in_the_way'] as const),
  ...(['unsaved', 'own_commits', 'not_clean', 'merge_conflict', 'merge_in_the_way'] as const),
  ...(['too_large', 'late', 'failed'] as const),
])
export type GitNo = z.infer<typeof NoSchema> | 'no_box'

const bytes = z.string()
const RawStateSchema = z.object({
  heads: z.array(bytes),
  ref: bytes.nullable(),
  rows: z
    .array(
      z.object({
        ...{ line: bytes, from: bytes.nullable(), binary: z.boolean() },
        entry: z.string().regex(/^[0-9a-f]{16}-[0-9a-f]{16}$/),
      }),
    )
    .max(CODE_PATHS_MAX),
  more: z.int().nonnegative(),
  ...{ branches: bytes, log: bytes, settings: bytes, programs: bytes.nullable() },
  there: z
    .object({ remote: bytes, ahead: z.int().nonnegative(), behind: z.int().nonnegative() })
    .nullable(),
})
/** Names and texts in it are bytes, written as latin1. */
export type RawState = z.infer<typeof RawStateSchema>
const DoneSchema = z.object({
  outcome: z.literal('done'),
  state: RawStateSchema.optional(),
  diff: z
    .object({
      kind: z.enum(['text', 'binary', 'too_large', 'submodule']),
      text: bytes.optional(),
      from: bytes.nullable(),
    })
    .optional(),
  copy: z.string().optional(),
  names: z.array(bytes).optional(),
  id: z.string().optional(),
  before: z.array(z.string()).nullable().optional(),
  packed: z.boolean().optional(),
  there: z.boolean().optional(),
  settings: bytes.optional(),
  programs: bytes.nullable().optional(),
  executable: z.array(z.string()).optional(),
  tips: z.array(z.string().refine(isId)).max(TIPS_MAX).optional(),
  moved: z.boolean().optional(),
  kept: z.array(z.string()).optional(),
  trouble: z
    .object({
      kind: z.enum(['unfinished', 'moved', 'committed', 'copied', 'inside']),
      names: z.array(bytes),
    })
    .optional(),
  left: z.array(bytes).optional(),
  held: z.array(z.object({ path: bytes, free: z.boolean() })).optional(),
  named: z.array(z.object({ path: bytes, free: z.boolean() })).optional(),
  tree: z.string().refine(isId).optional(),
  counts: z
    .array(
      z.object({
        path: bytes,
        added: z.int().nonnegative().nullable(),
        removed: z.int().nonnegative().nullable(),
      }),
    )
    .optional(),
  files: z.int().nonnegative().optional(),
  ignored: z.object({ count: z.int().nonnegative(), more: z.boolean() }).optional(),
  places: z
    .object({
      first: z.array(z.object({ name: bytes, count: z.int().positive() })).max(8),
      ...{ places: z.int().nonnegative(), files: z.int().nonnegative() },
    })
    .optional(),
  mark: z.hash('sha256').optional(),
  more: z.boolean().optional(),
  worktrees: z.int().nonnegative().optional(),
  about: z
    .object({
      ...{ behind: z.int().nonnegative(), lfs: z.boolean() },
      ...{ once: z.int().nonnegative(), names: z.array(bytes) },
      ...{ unsure: z.int().nonnegative(), tracked: z.array(bytes).nullable() },
    })
    .optional(),
  changes: z
    .array(z.object({ path: bytes, from: bytes.nullable(), text: bytes.nullable() }))
    .max(CODE_PATHS_MAX)
    .optional(),
  texts: z.array(z.object({ path: z.string(), text: bytes })).optional(),
})
const AnswerSchema = z.discriminatedUnion('outcome', [
  DoneSchema,
  z.object({ outcome: NoSchema, said: bytes.default('') }),
])
export type GitDone = z.infer<typeof DoneSchema>
export type GitAnswer = GitDone | { outcome: GitNo; said: string }

/** What the act may be large in: bytes, or else rows. */
const MOST = { diff: CODE_DIFF_MAX_BYTES, pack: TRANSFER_MAX_BYTES }

/** They may take longer. */
const LONG: readonly string[] = ['pack', 'pull', 'job', 'putBack', 'about', 'lost', 'stays', 'save', 'inBranch', 'home', 'first', 'firstSet'] // prettier-ignore

export type RunGit = (folder: GitFolder, ask: GitAsk) => Promise<GitAnswer>

const no = (outcome: GitNo, said = ''): GitAnswer => ({ outcome, said })

/** The answer after its mark, or null when it isn't one. */
function readAnswer(out: Buffer, mark: string): GitAnswer | null {
  if (out.toString('latin1', 0, mark.length + 1) !== `${mark}\n`) return null
  try {
    const text = inflateRawSync(out.subarray(mark.length + 1), {
      maxOutputLength: ANSWER_MAX_BYTES,
    })
    return AnswerSchema.parse(JSON.parse(text.toString('utf8')))
  } catch {
    return null
  }
}

export function createGitRun(deps: { sandbox: Pick<Sandbox, 'run'>; rows: GitRows }): RunGit {
  const { sandbox, rows } = deps
  return async ({ ref, root, key }, asked) => {
    const {
      body = Buffer.alloc(0),
      author,
      ...ask
    } = { body: undefined, author: undefined, ...asked }
    const long = LONG.includes(ask.act)
    const mark = randomBytes(16).toString('hex')
    const head = {
      ...{ ...ask, mark, git: gitCommands(author) },
      length: body.length,
      ms: long ? TRANSFER_OWN_MS : GIT_OWN_MS,
      most: MOST[ask.act as keyof typeof MOST] ?? CODE_PATHS_MAX,
    }
    const id = rows.begin({ folder: key, ref, command: `git ${ask.act}` })
    let code: number | null = null
    try {
      const end = await sandbox.run({
        requestId: randomUUID(),
        for: { codeCommandId: id },
        place: { sandbox: 'docker', network: false, folder: root },
        program: {
          kind: 'program',
          args: BOX_PROGRAM,
          stdin: Buffer.concat([Buffer.from(`${JSON.stringify(head)}\n`), body]),
        },
        timeoutMs: long ? TRANSFER_TIMEOUT_MS : GIT_TIMEOUT_MS,
        // Whoever asked may be gone; what was begun is ended all the same.
        signal: new AbortController().signal,
      })
      if (end.kind === 'unavailable') return no('no_box')
      if (end.kind !== 'exited') return no('late')
      code = end.code
      const answer = end.cut || end.code !== 0 ? null : readAnswer(end.out, mark)
      return answer ?? no('failed')
    } finally {
      rows.end(id, code)
    }
  }
}

/** One after another in a folder, whoever asks: the acts of `code-git.ts` and those of `transfer.ts`. */
export const inTurn = <T>(folder: GitFolder, work: () => Promise<T>): Promise<T> =>
  withKeyedLock(`code-git:${folder.key}`, work)

/** Once more when Git was busy, and a refusal as a person reads it. */
export function createGitAsk(
  deps: Parameters<typeof createGitRun>[0] & { sleep(ms: number): Promise<unknown> },
): (folder: GitFolder, asked: GitAsk) => Promise<GitDone> {
  const run = createGitRun(deps)
  return async (folder, asked) => {
    let answer = await run(folder, asked)
    if (answer.outcome === 'busy') {
      await deps.sleep(BUSY_MS)
      answer = await run(folder, asked)
    }
    if (answer.outcome !== 'done') throw refusalOf(answer.outcome, answer.said, asked.act)
    return answer
  }
}
