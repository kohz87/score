/** What the command check says about a shell command (brief RT.R3-3). `parts` are the commands it is made of. */
export type CommandCheck =
  | { kind: 'clear'; parts: readonly string[] }
  /** Every dangerous category that matched, sorted, without doubles. */
  | { kind: 'match'; keys: readonly string[]; parts: readonly string[] }
  /** Never run, whatever the settings say. */
  | { kind: 'blocked'; key: string }
