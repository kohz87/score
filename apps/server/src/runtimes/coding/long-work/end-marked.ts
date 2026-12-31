import { readdirSync, readFileSync } from 'node:fs'

// Ends what a check of a folder has left behind, known by a mark in its surroundings (rules-try.ts), also outside its group.

const ROUNDS = 20
const BETWEEN_MS = 5

export const processes = (): string[] => {
  try {
    return readdirSync('/proc').filter((name) => /^\d+$/.test(name))
  } catch {
    // Without /proc the group is all that Score can end.
    return []
  }
}

const REAL = {
  processes,
  /** Throws for a process that has ended, and for another person's, of which none is Score's. */
  surroundings: (id: string): string => readFileSync(`/proc/${id}/environ`, 'utf8'),
  end: (id: string): void => void process.kill(Number(id), 'SIGKILL'),
}

/** `before`: the processes from before the check. */
export async function endMarked(
  mark: string,
  before: ReadonlySet<string>,
  machine: typeof REAL = REAL,
): Promise<void> {
  // Again, for what was just being started.
  for (let round = 0; round < ROUNDS; round += 1) {
    let isOver = true
    for (const id of machine.processes())
      try {
        const has = machine.surroundings(id)
        // A process that is just becoming another program has none for a moment: it may be of the check.
        if (has === '' && !before.has(id)) isOver = false
        if (!has.split('\0').includes(mark)) continue
        machine.end(id)
        isOver = false
      } catch {
        // It has ended.
      }
    if (isOver) return
    await new Promise((resolve) => setTimeout(resolve, BETWEEN_MS))
  }
}
