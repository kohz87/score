import type { DeskPart, DeskUser } from '../browser-desks.ts'
import type { WaitHooks } from '../turn-tools.ts'
import type { Clock } from '../types.ts'
import { LostPlace } from './lost-place.ts'
import type { ToolResult } from './types.ts'

// A tool of a Score agent finds a person at its screen: it waits, and what it wanted to do is not done afterwards.

/** A person has the desk for 30 minutes at most (3.17.0). */
export const PERSON_WAIT_MS = 35 * 60_000
export const STILL_USED =
  'A person is still using this screen. Go on without it, or try again later.'
export const STOPPED = 'Stopped.'
const error = (text: string): ToolResult => ({ state: 'error', text })

export interface PersonWaitParts extends WaitHooks {
  part: Pick<DeskPart, 'waitForAgent' | 'personDrives' | 'told'>
  clock: Pick<Clock, 'sleep'>
}

/** The turn gives its place back meanwhile, as for a card. `used`: what was seen before doesn't count any more, and whether the session hears of the person now. */
export const personWait =
  (
    parts: PersonWaitParts,
    words: string,
    used: (id: string, user: DeskUser, told: boolean) => void,
  ) =>
  async (id: string, user: DeskUser, signal: AbortSignal): Promise<ToolResult> => {
    const { part } = parts
    const { runId } = user
    const over = new AbortController()
    parts.paused(runId)
    try {
      await Promise.race([
        part.waitForAgent(id, AbortSignal.any([signal, over.signal])),
        parts.clock.sleep(PERSON_WAIT_MS, AbortSignal.any([signal, over.signal])),
      ])
    } catch {
      // Whatever ended the wait: the look at who drives, below, decides.
    } finally {
      over.abort()
    }
    if (signal.aborted) return error(STOPPED)
    try {
      await parts.resume(runId, signal)
    } catch (failed) {
      if (signal.aborted) return error(STOPPED)
      throw new LostPlace(failed)
    }
    const told = !part.personDrives(id)
    used(id, user, told)
    if (!told) return error(STILL_USED)
    part.told(id, user)
    return error(words)
  }
