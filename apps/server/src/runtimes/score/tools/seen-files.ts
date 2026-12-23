/** Who read a file: a turn, or one of its helpers, which knows nothing of what the turn or another helper read. */
export interface Reader {
  runId: string
  helperId?: string | undefined
}

/** Which files somebody has read as a whole, and their hash then: a file is only replaced by who knows what is in it. */
export interface SeenFiles {
  get(by: Reader, path: string): string | null
  set(by: Reader, path: string, hash: string): void
  /** The file is gone: the next write makes a new one. */
  drop(by: Reader, path: string): void
  /** The run has ended, and its helpers with it. */
  forget(runId: string): void
}

export function createSeenFiles(): SeenFiles {
  const runs = new Map<string, Map<string, string>>()
  // No id of a helper has a colon in it.
  const key = ({ helperId = '' }: Reader, path: string) => `${helperId}:${path}`
  return {
    get: (by, path) => runs.get(by.runId)?.get(key(by, path)) ?? null,
    set(by, path, hash) {
      const files = runs.get(by.runId) ?? new Map<string, string>()
      runs.set(by.runId, files.set(key(by, path), hash))
    },
    drop: (by, path) => void runs.get(by.runId)?.delete(key(by, path)),
    forget: (runId) => void runs.delete(runId),
  }
}
