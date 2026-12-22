/** Which files a run has read as a whole, and their hash then: a file is only replaced by somebody who knows what is in it. */
export interface SeenFiles {
  get(runId: string, path: string): string | null
  set(runId: string, path: string, hash: string): void
  /** The file is gone: the next write makes a new one. */
  drop(runId: string, path: string): void
  /** The run has ended. */
  forget(runId: string): void
}

export function createSeenFiles(): SeenFiles {
  const runs = new Map<string, Map<string, string>>()
  return {
    get: (runId, path) => runs.get(runId)?.get(path) ?? null,
    set(runId, path, hash) {
      const files = runs.get(runId) ?? new Map<string, string>()
      runs.set(runId, files.set(path, hash))
    },
    drop: (runId, path) => void runs.get(runId)?.delete(path),
    forget: (runId) => void runs.delete(runId),
  }
}
