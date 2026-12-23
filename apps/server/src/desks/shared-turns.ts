import type { Clock } from '../runtimes/score/types.ts'
import { createBell } from './bell.ts'
import { DeskError } from './types.ts'

// The shared browser belongs to one agent at a time: from its first call in a turn to the end of that turn. A person needs
// none of this, they take it over as any other desk (score-lease.ts).

export const SHARED_WAIT_MS = 5 * 60_000
/** Those who wait look again this often: a turn may have ended without a word. */
const LOOK_MS = 5000

const OVER = 'This turn has ended, so it can’t use the shared browser.'

export interface SharedUser {
  agentId: string
  runId: string
}
export interface SharedTurns {
  /** Before each call. The turns are served in the order they came; one that has it goes straight on. Throws `DeskError`. */
  take(user: SharedUser, signal: AbortSignal): Promise<void>
  /** The turn ended, however it did. */
  end(runId: string): void
  /** The agent was removed. */
  agentGone(agentId: string): void
  /** Who has it now. */
  user(): SharedUser | null
}

export function createSharedTurns(deps: {
  /** The turn still runs. */
  running(runId: string): boolean
  nameOf(agentId: string): string
  clock: Clock
}): SharedTurns {
  const { clock } = deps
  const bell = createBell(clock)
  const line: { user: SharedUser; gone: boolean }[] = []
  let now: SharedUser | null = null

  const user = () => {
    if (now !== null && !deps.running(now.runId)) now = null
    return now
  }

  return {
    user,
    async take(asking, signal) {
      const until = clock.now() + SHARED_WAIT_MS
      const me = { user: asking, gone: false }
      line.push(me)
      try {
        for (;;) {
          signal.throwIfAborted()
          if (me.gone || !deps.running(asking.runId)) throw new DeskError(OVER)
          const has = user()
          if (has?.runId === asking.runId) return
          if (has === null && line[0] === me) {
            now = asking
            return
          }
          const left = until - clock.now()
          if (left <= 0) {
            const { agentId } = has ?? line[0]!.user
            throw new DeskError(`The shared browser is in use by ${deps.nameOf(agentId)}.`)
          }
          await bell.heard(Math.min(left, LOOK_MS), signal)
        }
      } finally {
        line.splice(line.indexOf(me), 1)
        bell.ring()
      }
    },
    end(runId) {
      for (const one of line) if (one.user.runId === runId) one.gone = true
      if (now?.runId === runId) now = null
      bell.ring()
    },
    agentGone(agentId) {
      for (const one of line) if (one.user.agentId === agentId) one.gone = true
      if (now?.agentId === agentId) now = null
      bell.ring()
    },
  }
}
