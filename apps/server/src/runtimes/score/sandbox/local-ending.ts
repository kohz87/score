import { bootId, childStart, realProcEnv, type MemberIdentity } from '../../coding/proc.ts'
import { signalGroup, signalPid } from '../../coding/pidfd-signal.ts'
import type { Clock } from '../types.ts'
import { waited } from './docker-client.ts'
import { createUntilGone, type UntilGone } from './until-gone.ts'

// Ending a local command, and going on until its processes are known to be gone. A process is named by its number and its
// start time together; one that has only the number is somebody else's.

export interface Processes {
  /** Whether that very process is still there. Null: this computer doesn't say. */
  lives(process: MemberIdentity): boolean | null
  /** Kills it and its group, and nothing when it isn't that process any more. */
  end(process: MemberIdentity): void
  /** When this child of `parent` began. Null: `parent` has no such child, whoever has the number now. */
  startOf(pid: number, parent: number): string | null
  bootId(): string | null
}

export const realProcesses: Processes = {
  lives({ pid, startTime }) {
    try {
      const stat = realProcEnv.stat(pid)
      // Z: ended, and only its number is left. bwrap has one thread, and the first process inside becomes one last of all.
      return stat !== null && stat[19] === startTime && stat[0] !== 'Z'
    } catch {
      return null
    }
  },
  end(process) {
    signalGroup(process.pid, process.startTime, 'SIGKILL')
    if (realProcesses.lives(process) !== false) signalPid(process.pid, process.startTime, 'SIGKILL')
  },
  startOf: childStart,
  bootId,
}

export interface LocalProcess {
  id: string
  runId: string
  /** bwrap, then the first process inside once it is known: while that one is there, something inside may be. */
  processes: MemberIdentity[]
}

export type Ender = UntilGone<LocalProcess>

const LOOK_MS = 5
/** The kernel ends what is inside as soon as bwrap is gone; it takes a moment. */
const BY_ITSELF_MS = 500
const AFTER_KILL_MS = 5000

export function createEnder(
  deps: { processes: Processes; clock: Clock },
  gone: (id: string) => void,
): Ender {
  const closed = new AbortController()
  const left = (target: LocalProcess) =>
    target.processes.filter((process) => deps.processes.lives(process) !== false)

  async function areGone(target: LocalProcess, ms: number): Promise<boolean> {
    for (let passed = 0; left(target).length > 0; passed += LOOK_MS)
      if (passed >= ms || !(await waited(deps.clock, LOOK_MS, closed.signal))) return false
    return true
  }

  return createUntilGone(deps.clock, closed, {
    key: ({ id }) => id,
    async attempt(target) {
      const [outer] = target.processes
      if (outer && deps.processes.lives(outer) !== false) deps.processes.end(outer)
      if (await areGone(target, BY_ITSELF_MS)) return true
      for (const process of left(target)) deps.processes.end(process)
      return areGone(target, AFTER_KILL_MS)
    },
    gone: ({ id }) => gone(id),
  })
}
