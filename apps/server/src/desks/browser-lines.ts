import { connect } from 'node:net'
import type { Duplex } from 'node:stream'
import { inTime } from '../runtimes/score/sandbox/docker-client.ts'
import type { Clock } from '../runtimes/score/types.ts'
import { createBrowser } from './browser/page.ts'
import type { Browser, BrowserWaits, PageSize } from './browser/types.ts'
import { createWire, type Wire } from './browser/wire.ts'
import type { DeskId } from './types.ts'

// Score's hold on the browser of each desk. While a person drives there is none: not only does the agent wait, nothing of
// Score's hears the page or answers for it (R6-7b). Afterwards a new line finds the page as the person left it, and what was
// read before is void, so the agent has to read it again.

/** For the browser's word that it holds nothing any more. The line is closed without it, too. */
const LET_GO_MS = 2000

export interface BrowserLines {
  /** The agent's browser, connected when it is first needed. Only inside `ScoreLease.act`. */
  of(id: DeskId, controlSocket: string): Browser
  /** Before a person drives. The browser's own windows, dialogs and ways to other sites are theirs then. */
  letGo(id: DeskId): Promise<void>
  /** The one that is connected now, or null. It connects nothing. */
  known(id: DeskId): Browser | null
  /** The desk went off: nobody is left to be told. */
  drop(id: DeskId): void
  close(): void
}

export function createBrowserLines(deps: {
  onLeave(id: DeskId, from: string, to: string): Promise<boolean>
  /** `BrowserDeps.onRequest`. */
  onRequest?(id: DeskId, site: string): void
  connect?: (path: string) => Duplex
  /** Tests: shorter ones. */
  waits?: BrowserWaits | undefined
  /** Whether this desk is for one app that is worked on (`BrowserDeps.app`). */
  isApp?(id: DeskId): boolean
  clock: Clock
}): BrowserLines {
  /** Of the desks of apps, as long as they are on. */
  const sizes = new Map<DeskId, { size: PageSize | null }>()
  const appOf = (id: DeskId) => {
    if (!deps.isApp?.(id)) return {}
    if (!sizes.has(id)) sizes.set(id, { size: null })
    return { app: sizes.get(id)! }
  }
  const lines = new Map<DeskId, { wire: Wire; browser: Browser }>()
  return {
    of(id, controlSocket) {
      const known = lines.get(id)
      if (known) return known.browser
      const wire = createWire((deps.connect ?? ((path) => connect(path)))(controlSocket))
      const browser = createBrowser(wire, {
        onLeave: (from, to) => deps.onLeave(id, from, to),
        ...(deps.waits ? { waits: deps.waits } : {}),
        ...appOf(id),
        onRequest: (site) => deps.onRequest?.(id, site),
        onClosed() {
          if (lines.get(id)?.wire === wire) lines.delete(id)
        },
      })
      lines.set(id, { wire, browser })
      return browser
    },
    async letGo(id) {
      const line = lines.get(id)
      if (!line) return
      lines.delete(id)
      const off = { autoAttach: false, waitForDebuggerOnStart: false, flatten: true }
      try {
        // The line's other end stays open when this one closes, so the browser has to be told: else it would go on holding
        // new pages and requests for a word from Score.
        const told = line.wire.send('Target.setAutoAttach', off).catch(() => undefined)
        await inTime(deps.clock, told, LET_GO_MS)
      } finally {
        line.wire.close()
      }
    },
    known: (id) => lines.get(id)?.browser ?? null,
    drop(id) {
      const line = lines.get(id)
      lines.delete(id)
      sizes.delete(id)
      line?.wire.close()
    },
    close() {
      for (const { wire } of [...lines.values()]) wire.close()
    },
  }
}
