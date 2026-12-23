import { join } from 'node:path'
import type { LeaseKeeper } from '../../desks/takeover.ts'
import type { CommandRequest, RewindOutcome } from '../bridge/rewind-broker.ts'
import { readLease } from './bot-screen-lease.ts'

const ASK_MS = 10_000

export interface HermesLeaseDeps {
  /** Sends a command to the profile's plugin (the rewind broker's `ask`); undefined when no bridge is wired. */
  ask:
    | ((profile: string, req: CommandRequest, timeoutMs: number) => Promise<RewindOutcome>)
    | undefined
  profileHome: (agentId: string) => string | null
}

/**
 * Hermes' lease of a Bot Desktop. It is taken and returned only through Hermes' own lease functions, run by Score's plugin in
 * the profile's gateway; Score never writes Hermes' files.
 */
export function hermesLeaseKeeper({ ask, profileHome }: HermesLeaseDeps): LeaseKeeper {
  return {
    viewers: 'score:',
    ready: () => (ask ? null : 'Score’s plugin isn’t connected to Hermes here.'),
    async take(id, viewerId) {
      const answer: RewindOutcome = ask
        ? await ask(id, { kind: 'desktop_take', viewerId }, ASK_MS)
        : { status: 'unavailable' }
      const lease = answer.status === 'done' ? answer.lease : undefined
      if (lease?.holder === 'human' && lease.viewerId === viewerId)
        return { ok: true, epoch: lease.epoch }
      // The plugin refuses to take a screen another person holds and answers with their lease.
      if (lease?.holder === 'human')
        return { ok: false, why: 'busy', message: 'Someone has already taken over this screen.' }
      return answer.status === 'unavailable'
        ? {
            ok: false,
            why: 'unavailable',
            message: 'Score’s plugin isn’t running in this agent’s Hermes gateway.',
          }
        : { ok: false, why: 'failed', message: 'Hermes didn’t hand over the screen. Try again.' }
    },
    touch(id, viewerId) {
      void ask?.(id, { kind: 'desktop_touch', viewerId }, ASK_MS)
    },
    async handBack(id, viewerId, known) {
      if (!ask) return false
      // No profile any more (the agent was removed): there is no screen and no gateway to hand back to.
      const home = profileHome(id)
      if (!home) return true
      let epoch = known
      if (epoch === null) {
        // Hermes may have granted a take whose answer never came: hand back only what the lease names as ours.
        const lease = await readLease(join(home, 'bot-desktop'))
        if (lease.viewerId !== viewerId) return true
        epoch = lease.epoch
      }
      const answer = await ask(id, { kind: 'desktop_hand_back', viewerId, epoch }, ASK_MS)
      return answer.status === 'done'
    },
  }
}
