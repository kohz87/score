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
}
export interface PlaceLook {
  /** For the person, before Start. */
  notes: string[]
  /** Files the copy won't have and that can be brought along: their names in the project. */
  leftOut: string[]
  /** There may be more. */
  leftOutMore: boolean
}
/** Each may refuse with an `HttpError` whose text a person reads. */
export interface GoalPlace {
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
