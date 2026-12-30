import { inTime } from '../runtimes/score/sandbox/docker-client.ts'
import type { Clock } from '../runtimes/score/types.ts'
import { createBell, type Bell } from './bell.ts'
import type { LeaseKeeper } from './takeover.ts'
import { DeskError, type DeskId } from './types.ts'
import type { LeaseView } from './view/types.ts'

// Who drives a desk of Score's: its agent or one person, never both (R6-7a). It is kept in memory only. A desk doesn't outlive
// Score, so after a restart nobody holds one; the rows of `bot_takeovers` that were left end at the first look (takeover.ts).

/** For the agent's step under way. Then it is stopped. */
export const ACT_MS = 15_000
/** For a stopped step to end. */
const STOP_MS = 2000
const LET_GO_MS = 5000
/** A take-over ends after 30 minutes. */
export const AGENT_WAITS_MS = 35 * 60_000
/** Those who wait look again this often: a desk can go off without a word. */
const LOOK_MS = 5000

const OFF = 'The screen isn’t running right now.'
const BUSY = 'Someone has already taken over this screen.'
const STUCK = 'The agent’s last step on this screen didn’t end. Try again in a moment.'
const TAKEN =
  'A person took over this screen before this was done. Read the page again when it is yours.'
const LONG = 'A person is still using this screen. Try again later.'

export interface ScoreLeaseDeps {
  /** The desk is on. */
  running(id: DeskId): boolean
  /** Why a desk that isn't on went off, when nobody had wanted that; else null. */
  why?(id: DeskId): Promise<string | null>
  /** How long one step may go on that nobody can stop. Left out: a step ends soon after it is told to. */
  longestMs?(id: DeskId): number
  /** Keeps the desk from going off by itself. */
  used(id: DeskId): void
  /**
   * Score lets go of the desk's browser before a person gets it (`BrowserLines.letGo`): so it answers no dialog of the page
   * for them, holds none of their ways to another site, and hears nothing of what they do.
   */
  letGo(id: DeskId): Promise<void>
  /** A person gave back a desk that still runs. */
  given?(id: DeskId): void
  clock: Clock
}

export interface Turn {
  /** Ends with the caller's signal, and when a person has waited long enough. Do nothing on the desk after it. */
  signal: AbortSignal
  /** Changes with every change of hands: another one than at the last reading means a person was here since. */
  epoch: number
}

export interface ScoreLease extends LeaseKeeper {
  lease(id: DeskId): LeaseView
  /** A person has it, or is about to. */
  driving(id: DeskId): boolean
  /** A person has control, or a step of the agent runs. */
  inUse(id: DeskId): boolean
  /** Resolves when the desk is the agent's. A person may take it right after, so the step itself goes through `act`. */
  waitForAgent(id: DeskId, signal: AbortSignal): Promise<void>
  /** The only way for an agent to do or see something on a desk. Waits as `waitForAgent` does. */
  act<T>(id: DeskId, signal: AbortSignal, work: (turn: Turn) => Promise<T>): Promise<T>
}

interface Hold {
  viewerId: string | null
  /** Waits for the agent's step to end; no new one begins. */
  asking: boolean
  epoch: number
  steps: Set<AbortController>
  bell: Bell
}

export function createScoreLease(deps: ScoreLeaseDeps): ScoreLease {
  const { clock } = deps
  const holds = new Map<DeskId, Hold>()

  /** As it is now: a person's hold ends with the desk. */
  function holdOf(id: DeskId): Hold {
    let hold = holds.get(id)
    if (!hold) {
      hold = { viewerId: null, asking: false, epoch: 0, steps: new Set(), bell: createBell(clock) }
      holds.set(id, hold)
    }
    if (hold.viewerId !== null && !deps.running(id)) release(hold)
    return hold
  }
  function release(hold: Hold): void {
    hold.viewerId = null
    hold.epoch += 1
    hold.bell.ring()
  }

  /** Until no step of the agent runs. */
  async function stepsOver(hold: Hold, ms: number): Promise<boolean> {
    const until = clock.now() + ms
    while (hold.steps.size > 0) {
      const left = until - clock.now()
      if (left <= 0) return false
      await hold.bell.heard(left, new AbortController().signal)
    }
    return true
  }

  async function agents(id: DeskId, signal: AbortSignal): Promise<Hold> {
    const until = clock.now() + AGENT_WAITS_MS
    for (;;) {
      signal.throwIfAborted()
      const hold = holdOf(id)
      if (hold.viewerId === null && !hold.asking) return hold
      const left = until - clock.now()
      if (left <= 0) throw new DeskError(LONG)
      await hold.bell.heard(Math.min(left, LOOK_MS), signal)
    }
  }
  const off = async (id: DeskId) =>
    ({ ok: false, why: 'unavailable', message: (await deps.why?.(id)) ?? OFF }) as const
  const isAgents = (hold: Hold) => hold.viewerId === null && !hold.asking

  return {
    viewers: 'desk:',
    ready: () => null,

    async take(id, viewerId) {
      const hold = holdOf(id)
      if (!deps.running(id)) return off(id)
      if (!isAgents(hold)) return { ok: false, why: 'busy', message: BUSY }
      const longest = deps.longestMs?.(id) ?? 0
      hold.asking = true
      try {
        if (!(await stepsOver(hold, ACT_MS))) {
          for (const step of hold.steps) step.abort(new DeskError(TAKEN))
          if (!(await stepsOver(hold, Math.max(0, longest - ACT_MS) + STOP_MS)))
            return { ok: false, why: 'failed', message: STUCK }
        }
        const gone = deps.letGo(id).then(() => true, () => false) // prettier-ignore
        if ((await inTime(clock, gone, Math.max(LET_GO_MS, longest + STOP_MS))) !== true)
          return { ok: false, why: 'failed', message: STUCK }
        if (!deps.running(id)) return off(id)
        hold.viewerId = viewerId
        hold.epoch += 1
        deps.used(id)
        return { ok: true, epoch: hold.epoch }
      } finally {
        hold.asking = false
        hold.bell.ring()
      }
    },
    touch(id, viewerId) {
      if (holdOf(id).viewerId === viewerId) deps.used(id)
    },
    handBack(id, viewerId, epoch) {
      const hold = holdOf(id)
      if (hold.viewerId === viewerId && (epoch === null || epoch === hold.epoch)) {
        // The time without use counts from now.
        deps.used(id)
        release(hold)
        if (deps.running(id)) deps.given?.(id)
      }
      return Promise.resolve(true)
    },

    lease(id) {
      const { viewerId, epoch } = holdOf(id)
      return { holder: viewerId === null ? 'agent' : 'human', viewerId, epoch }
    },
    driving: (id) => !isAgents(holdOf(id)),
    inUse(id) {
      const hold = holdOf(id)
      return !isAgents(hold) || hold.steps.size > 0
    },
    async waitForAgent(id, signal) {
      await agents(id, signal)
    },
    async act(id, signal, work) {
      let hold = await agents(id, signal)
      // Somebody may have been quicker in the moment in between. From here to `add` nothing waits.
      while (!isAgents(hold)) hold = await agents(id, signal)
      const step = new AbortController()
      hold.steps.add(step)
      deps.used(id)
      try {
        return await work({ signal: AbortSignal.any([signal, step.signal]), epoch: hold.epoch })
      } finally {
        hold.steps.delete(step)
        deps.used(id)
        hold.bell.ring()
      }
    },
  }
}
