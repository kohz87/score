import type { CodeAsk, GoalGit, GoalGitLook, GoalGitSet, GoalMergeSeen, GoalNamedFile } from '@score/contract' // prettier-ignore
import { HttpError } from '../../../errors.ts'

// Where a goal's work happens (decision 241): Score's copy of the project, or, in fake mode, the agents' own folders.

export interface WorkChat {
  jobId: string
  agentId: string
}
export interface GoalFile {
  path: string
  /** Null: not a text. */
  added: number | null
  removed: number | null
}
/** A file that Score put there for the goal and that is never committed. */
export interface Brought {
  /** As the person ticked it. */
  name: string
  /** Where it lies: in the copy, or a whole path above it. */
  place: string
  /** What Git would call its text. */
  ids: string[]
}
/** The work of a goal as it goes to the person. */
export interface HomeWork {
  root: string
  branch: string
  base?: string | null
}
/** A commit on the goal's branch has a file that was only brought along, for this goal or another one of the project. */
export class HoldsBrought extends HttpError {
  constructor(words: string) {
    super(409, 'conflict', words)
  }
}
export interface MadePlace {
  /** Null: no copy; each agent works in its own folder. */
  root: string | null
  branch: string | null
  base: string | null
  /** What the person should know: what the copy doesn't have. */
  note: string | null
  /** The person's files that went along. Those above the copy are instructions, the outermost first. */
  brought?: readonly Brought[]
}
export interface SavedPlace {
  /** The same id means the same files. */
  tree: string
  /** The newest commit on the goal's branch; null: nothing is committed here. */
  commit: string | null
  files: GoalFile[]
  filesLeft: number
  /** Why nothing can be committed as the copy is now, in a sentence; its agent can put it right. */
  trouble?: string | null
  /** The person hears of it at once. */
  isGrave?: boolean
  /** Worktrees of sub-agents with work that isn't on the goal's branch. They are never committed. */
  leftBehind?: readonly string[]
  /** Files left out of the commit because one of that name was brought along once. Not those brought for this goal: they never go in. */
  notSaved?: readonly GoalNamedFile[]
  /** Such files that an agent committed itself. */
  held?: readonly GoalNamedFile[]
}
export interface PlaceLook {
  /** The disk of its copy is too full now for an app that agents look at. */
  lowDisk?: { freeGb: number; needsGb: number } | null
  /** For the person, before Start. */
  notes: string[]
  /** Files the copy won't have and that can be brought along: their names in the project. */
  leftOut: string[]
  /** There may be more. */
  leftOutMore: boolean
  /** Of the same kind, but there may be a key in them. */
  mayHoldKeys: string[]
  /** Absent: the place needs no Git. */
  git?: GoalGit
}
/** What the person decided against the usual, by paths: to save it all the same, or to leave it out. */
export interface GitChoices {
  save: ReadonlySet<string>
  leave: ReadonlySet<string>
}
/** Git for the folder a goal would work from (decision 258). The last two only for a person's press. */
export interface GoalGitPlace {
  stateOf(chat: WorkChat): Promise<GoalGit>
  look(chat: WorkChat, choices: GitChoices): Promise<GoalGitLook>
  /** `choices`: those that `seen` was shown for. */
  setUp(chat: WorkChat, seen: string, choices: GitChoices): Promise<GoalGitSet>
}
/** The way of the work to the person, each step only with their press (decision 243). Each refuses with a sentence for them. */
export interface GoalHome {
  /** What a merge would go into, and what of. Refuses when it couldn't work now. */
  look(work: HomeWork): Promise<GoalMergeSeen>
  /** Into the branch of the person's folder, as they saw both. When it doesn't fit, nothing is changed. */
  merge(work: HomeWork, seen: GoalMergeSeen): Promise<void>
  /** Whether the project's branch has this commit. */
  has(work: HomeWork, into: string, commit: string): Promise<boolean>
  /** Whether the project has a remote to push to. */
  hasRemote(work: HomeWork): Promise<boolean>
  /** Only makes the question. `merged`: the branch it was merged into, which then is the one to push. */
  push(work: HomeWork, merged: string | null): Promise<CodeAsk>
}
/** Each may refuse with an `HttpError` whose text a person reads. */
export interface GoalPlace {
  /** Absent: there is no copy to take the work from. */
  home?: GoalHome
  /** Absent: the place needs no Git. */
  git?: GoalGitPlace
  look(chat: WorkChat): Promise<PlaceLook>
  /**
   * A new branch in the chat's copy. `bring`: names from `look`; what isn't on offer any more is left out and said. `withKeys`: those
   * ticked although there may be a key in them. `before`: what the chat's earlier goals brought, the newest first.
   */
  make(
    chat: WorkChat,
    bring: readonly string[],
    more?: {
      withKeys?: readonly string[]
      before?: readonly { root: string; brought: readonly Brought[] }[]
    },
  ): Promise<MadePlace>
  /**
   * The person's installed packages go into the copy where it has none, once. Comes back with a sentence for the person and the agents; null:
   * there is nothing to say. Rejects when `signal` ends it, and then nothing of it stays. Absent: there are no copies.
   */
  packages?(
    at: MadePlace,
    way: { signal: AbortSignal; progress(this: void, done: number, total: number): void },
  ): Promise<string | null>
  /** One text for the lock files in the copy: another text means other packages. */
  locks?(at: MadePlace): Promise<string>
  /** `message` null: only looked at. */
  save(chat: WorkChat, at: MadePlace, message: string | null): Promise<SavedPlace>
  /**
   * The person says that this is another file than the one that was brought along: its name may be committed from now on. Then as `save`;
   * `before`: the newest commit until then. Refuses when its text was brought along. Absent: there are no copies.
   */
  saveName?(
    chat: WorkChat,
    at: MadePlace,
    path: string,
    message: string | null,
  ): Promise<{ saved: SavedPlace; before: string | null }>
  /** The chat's next goal gets a new copy; the one at `root` stays as it is. Absent: there are no copies. */
  startClean?(root: string): Promise<void>
  /** One that was set aside. Absent: there are no copies. */
  oldCopy?: {
    /** What would be lost with it, in sentences; null: nothing. `seen`: of the very state that this was said of. */
    lost(root: string): Promise<{ lost: string | null; seen: string }>
    /** For good. `seen`: what the person was told of; refuses when something could be lost and it is another by now. */
    remove(root: string, seen: string): Promise<void>
  }
  /** Score itself runs a command there, to its end or until `signal` or the time ends it: `minutes`, or an hour. `late`: the time did. */
  run(
    chat: WorkChat,
    at: MadePlace,
    command: string,
    signal: AbortSignal,
    minutes?: number,
  ): Promise<{ met: boolean; note: string; late?: boolean }>
}
