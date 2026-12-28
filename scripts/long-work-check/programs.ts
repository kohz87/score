import { randomUUID } from 'node:crypto'
import { readdirSync, readFileSync, readlinkSync } from 'node:fs'
import { sep } from 'node:path'
import { realProcEnv } from '../../apps/server/src/runtimes/coding/proc.ts'

interface Row {
  pid: number
  parent: number
  session: number
  start: string
}

function table(): Map<number, Row> {
  const rows = new Map<number, Row>()
  for (const name of readdirSync('/proc')) {
    if (!/^\d+$/.test(name) || Number(name) === process.pid) continue
    try {
      const fields = realProcEnv.stat(Number(name))
      if (!fields || fields[0] === 'Z') continue
      const [parent, session] = [Number(fields[1]), Number(fields[3])]
      rows.set(Number(name), { pid: Number(name), parent, session, start: fields[19]! })
    } catch {
      // Gone meanwhile.
    }
  }
  return rows
}
const pause = (ms: number) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
const WAIT_MS = 3_000

/**
 * The programs that this check started, and what they started in turn. Nobody else's: the person may have a shell open in the
 * made-up folder. Known by the one that started them, by their session, and by a mark in their environment for one that left both
 * before it was seen.
 */
export class Programs {
  /** For the environment of each program that is started. */
  readonly env: Readonly<Record<string, string>> = { SCORE_LONG_WORK_CHECK: randomUUID() }
  private readonly known = new Map<number, string>()

  constructor(private readonly root: string) {}

  /** Right after the start, while it can't have ended unseen. */
  started(pid: number): void {
    const start = realProcEnv.stat(pid)?.[19]
    if (start !== undefined) this.known.set(pid, start)
  }

  /** Those that still run. */
  running(): number[] {
    const rows = table()
    const same = (pid: number) => rows.get(pid)?.start === this.known.get(pid)
    const isOurs = ({ pid, parent, session }: Row) =>
      (this.known.has(parent) && same(parent)) ||
      // Its leader may be gone. No other program gets that number while the session lasts.
      (this.known.has(session) && (!rows.has(session) || same(session))) ||
      this.marked(pid)
    for (let found = true; found;) {
      found = false
      for (const row of rows.values())
        if (this.known.get(row.pid) !== row.start && isOurs(row)) {
          this.known.set(row.pid, row.start)
          found = true
        }
    }
    const sessions = new Set([...rows.values()].map(({ session }) => session))
    for (const pid of [...this.known.keys()])
      if (!same(pid) && !sessions.has(pid)) this.known.delete(pid)
    return [...this.known.keys()].filter(same)
  }

  /** Only of what works in the made-up folder the environment is looked at. */
  private marked(pid: number): boolean {
    try {
      const cwd = readlinkSync(`/proc/${pid}/cwd`)
      if (cwd !== this.root && !cwd.startsWith(this.root + sep)) return false
      const [[name, value]] = Object.entries(this.env) as [[string, string]]
      return readFileSync(`/proc/${pid}/environ`, 'utf8').split('\0').includes(`${name}=${value}`)
    } catch {
      // Gone, or somebody else's.
      return false
    }
  }

  /** All of them, at once, and waits until they are gone. */
  end(): void {
    const until = Date.now() + WAIT_MS
    for (let left = this.running(); left.length > 0 && Date.now() < until; left = this.running()) {
      for (const pid of left)
        try {
          process.kill(pid, 'SIGKILL')
        } catch {
          // Gone meanwhile.
        }
      pause(20)
    }
  }
}
