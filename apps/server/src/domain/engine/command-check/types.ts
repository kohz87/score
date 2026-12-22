/** What the command check says about a shell command (brief RT.R3-3). `parts` are the commands it is made of. */
export type CommandCheck =
  | { kind: 'clear'; parts: readonly string[] }
  /** Every dangerous category that matched, sorted, without doubles. `partial`: the reading stopped, so `parts` may miss some. */
  | { kind: 'match'; keys: readonly string[]; parts: readonly string[]; partial?: true }
  /** Never run, whatever the settings say. */
  | { kind: 'blocked'; key: string }
