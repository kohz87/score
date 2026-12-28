import { mkdirSync, readdirSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

// The turns for a lock between processes. A folder is the lock (mkdir is atomic across processes); who waits has a file in
// `<lock>.queue`, and the oldest goes next. Without the turns the worker that gave a lock back took it again at once, and another
// one waited for as long as its test may last (NEW LW-s-20).

/** One left by a worker that crashed is taken away after this. */
const STALE_MS = 60_000
export interface QueueOptions {
  staleMs?: number
  /** So long with nobody's turn ending: something hangs. */
  stuckMs: number
  /** Each time that somebody before this one is done. */
  onMove?: () => void
}
let made = 0

const ageOf = (path: string): number | null => {
  try {
    return Date.now() - statSync(path).mtimeMs
  } catch {
    return null // gone meanwhile
  }
}
const touch = (path: string) => {
  try {
    utimesSync(path, new Date(), new Date())
  } catch {
    // Gone meanwhile.
  }
}

/** Waits for its turn, and returns what ends it. */
export async function takeTurn(lock: string, options: QueueOptions): Promise<() => void> {
  const { staleMs = STALE_MS, stuckMs, onMove } = options
  const queue = `${lock}.queue`
  mkdirSync(queue, { recursive: true })
  const name = [Date.now(), process.pid, (made += 1)].map((n) => String(n).padStart(15, '0')).join('-') // prettier-ignore
  const mine = join(queue, name)
  writeFileSync(mine, '')
  let since = Date.now()
  let seen: string | null = null
  try {
    for (;;) {
      touch(mine)
      const ahead = readdirSync(queue).filter((one) => one < name)
      for (const one of ahead)
        if ((ageOf(join(queue, one)) ?? 0) > staleMs) rmSync(join(queue, one), { force: true })
      if (ahead.length === 0)
        try {
          mkdirSync(lock)
          break
        } catch {
          if ((ageOf(lock) ?? 0) > staleMs) rmSync(lock, { recursive: true, force: true })
        }
      const now = ahead.join()
      if (now !== seen) {
        seen = now
        since = Date.now()
        onMove?.()
      } else if (Date.now() - since > stuckMs) throw new Error('Nobody’s turn ended.')
      await new Promise((resolve) => setTimeout(resolve, 100))
    }
  } finally {
    rmSync(mine, { force: true })
  }
  // A holder that is alive keeps the lock fresh, however long its test runs on a busy machine.
  const beat = setInterval(() => touch(lock), staleMs / 6)
  beat.unref()
  return () => {
    clearInterval(beat)
    rmSync(lock, { recursive: true, force: true })
  }
}
