import type { CodeAsk, GoalMergeSeen } from '@score/contract'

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
export interface MadePlace {
  /** Null: no copy; each agent works in its own folder. */
  root: string | null
  branch: string | null
  base: string | null
  /** What the person should know: what the copy doesn't have. */
  note: string | null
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
  /** Worktrees of sub-agents with work that isn't on the goal's branch. They are never committed. */
  leftBehind?: readonly string[]
}
export interface PlaceLook {
  /** For the person, before Start. */
  notes: string[]
  /** Files the copy won't have and that can be brought along: their names in the project. */
  leftOut: string[]
  /** There may be more. */
  leftOutMore: boolean
}
/** The way of the work to the person, each step only with their press (decision 243). Each refuses with a sentence for them. */
export interface GoalHome {
  /** What a merge would go into, and what of. Refuses when it couldn't work now. */
  look(work: { root: string; branch: string }): Promise<GoalMergeSeen>
  /** Into the branch of the person's folder, as they saw both. When it doesn't fit, nothing is changed. */
  merge(work: { root: string; branch: string }, seen: GoalMergeSeen): Promise<void>
  /** Only makes the question. `merged`: the branch it was merged into, which then is the one to push. */
  push(work: { root: string; branch: string }, merged: string | null): Promise<CodeAsk>
}
/** Each may refuse with an `HttpError` whose text a person reads. */
export interface GoalPlace {
  /** Absent: there is no copy to take the work from. */
  home?: GoalHome
  look(chat: WorkChat): Promise<PlaceLook>
  /** A new branch in the chat's copy. `bring`: names from `look`; what isn't on offer any more is left out and said. */
  make(chat: WorkChat, bring: readonly string[]): Promise<MadePlace>
  /** `message` null: only looked at. */
  save(chat: WorkChat, at: MadePlace, message: string | null): Promise<SavedPlace>
  /** Score itself runs a command there, to its end or until `signal` ends it. */
  run(
    chat: WorkChat,
    at: MadePlace,
    command: string,
    signal: AbortSignal,
  ): Promise<{ met: boolean; note: string }>
}
