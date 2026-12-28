import { readFileSync } from 'node:fs'

/**
 * How many programs the system has ended for want of memory since it started, on the whole computer; 0 when it doesn't say. The
 * system ends an app that wants more than its box may have without a word, and everything that could tell of it is gone with it.
 */
export function endedForMemory(): number {
  try {
    return Number(/^oom_kill (\d+)$/m.exec(readFileSync('/proc/vmstat', 'utf8'))?.[1] ?? 0)
  } catch {
    return 0
  }
}
