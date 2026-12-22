import { join } from 'node:path'
import { type ScreenSource, UNREADABLE_LEASE } from '../../desks/view/types.ts'
import { readLease, sandboxed } from './bot-screen-lease.ts'

/**
 * Where Hermes keeps a profile's Bot Desktop (3.3.0, decision 135, docs/briefs/3.3.0-bot-screen.md): Xvnc listens on
 * `<profile home>/bot-desktop/rfb.sock` (0600, no TCP), and `lease.json` beside it says who holds the screen. Hermes'
 * own input filter sits on its dashboard bridge, not on this socket, so the viewer is the filter (desks/view/).
 * `profileHome` is null when Score doesn't know the profile.
 */
export function hermesScreenSource(profileHome: (agentId: string) => string | null): ScreenSource {
  const folderOf = (agentId: string) => {
    const home = profileHome(agentId)
    return home ? join(home, 'bot-desktop') : null
  }
  return {
    async place(agentId) {
      const folder = folderOf(agentId)
      if (!folder)
        return { state: 'unavailable', reason: 'Score doesn’t know this agent’s profile.' }
      if (await sandboxed(folder)) return { state: 'sandboxed' }
      return { folder, socket: join(folder, 'rfb.sock') }
    },
    async lease(agentId) {
      const folder = folderOf(agentId)
      return folder ? readLease(folder) : UNREADABLE_LEASE
    },
  }
}
