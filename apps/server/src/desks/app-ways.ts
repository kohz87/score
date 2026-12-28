import type { Duplex } from 'node:stream'
import type { DeskId } from './types.ts'

// A desk for one app that is worked on, instead of the web: its browser reaches that app and nothing else, whoever drives
// it. The app has no address on any network; Score alone has the line to it (decision 249).

export interface AppWay {
  /** `hostKeyOf` of the address under which the app believes to be. */
  site: string
  /** A new connection to the app, or null when it doesn't take one. */
  connect(this: void): Promise<Duplex | null>
}

export interface AppWays {
  /** Whether this desk is for an app at all. Then it never reaches the web, also while it has no app. */
  isFor(desk: DeskId): boolean
  siteOf(desk: DeskId): string | null
  /** The connection its browser asked for; null for every address but the app's own. */
  connect(desk: DeskId, to: { host: string; port: number }): Promise<Duplex | null>
}

export interface OpenAppWays extends AppWays {
  /** From now on this desk has this app, or none. */
  lend(desk: DeskId, way: AppWay | null): void
}

/** `always`: desks that are for apps although they have none now, such as those of coding agents. */
export function createAppWays(always: (desk: DeskId) => boolean): OpenAppWays {
  const ways = new Map<DeskId, AppWay>()
  return {
    isFor: (desk) => ways.has(desk) || always(desk),
    siteOf: (desk) => ways.get(desk)?.site ?? null,
    async connect(desk, { host, port }) {
      const way = ways.get(desk)
      if (!way || way.site !== `http://${host.toLowerCase()}:${port}`) return null
      return way.connect()
    },
    lend(desk, way) {
      if (way) ways.set(desk, way)
      else ways.delete(desk)
    },
  }
}
