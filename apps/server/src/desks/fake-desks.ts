import { chmodSync, mkdtempSync, rmSync } from 'node:fs'
import { createServer, type Server, type Socket } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Duplex } from 'node:stream'
import { createFakeBrowser, type FakeBrowser } from './browser/fake-browser.ts'
import type { FakeWeb } from './browser/fake-pages.ts'
import { connectFakeDesktop } from './desktop/fake-desktop.ts'
import { SCREEN } from './desktop/types.ts'
import { SHARED_OFF, TURNED_OFF, type DeskKeeper, type DesksDeps } from './desks.ts'
import { connectFakeScreen } from './fake-screen.ts'
import { createSeenHosts, type SeenHosts } from './proxy/seen-hosts.ts'
import {
  DeskError,
  DESKTOP_BROKE,
  SHARED_DESK,
  type DeskId,
  type DeskPaths,
  type ScreenKind,
} from './types.ts'

// The desks of fake mode: a made-up browser and its screen, in this process. Nothing is started, and nobody is asked. The
// gate, the lease, the take-over and the viewer are the real ones. The viewer looks at who owns a screen's socket, so there
// is a real one in a folder of this process's own; nobody ever connects to it.

export interface FakeDesks {
  keeper(this: void, parts: Pick<DesksDeps, 'inUse' | 'proxy'>): DeskKeeper
  connect(this: void, controlSocket: string): Duplex
  screen(this: void, socket: string): Socket
  browserOf(id: DeskId): FakeBrowser | null
  /** The made-up hosts that its pages asked for. */
  hosts: Pick<SeenHosts, 'list' | 'forget'>
}

export function createFakeDesks({
  sharedOn,
  webOf,
  kindOf,
}: {
  sharedOn: () => boolean
  /** `DesksDeps.kindOf`. */
  kindOf?: ((id: DeskId) => ScreenKind | null) | undefined
  /** What a desk reaches instead of the made-up web. */
  webOf?: (id: DeskId) => FakeWeb | undefined
}): FakeDesks {
  const on = new Map<
    DeskId,
    { paths: DeskPaths; browser: FakeBrowser; server: Server; programs: string[] }
  >()
  let folder: string | null = null
  let closed = false
  const noted = new WeakMap<FakeBrowser, number>()
  const seen = createSeenHosts({ now: Date.now, log: () => undefined })
  /** What the browser sent since the last look: there is no way out here that could say so. */
  const noteSent = (id: DeskId) => {
    const browser = on.get(id)?.browser
    if (!browser) return
    for (const url of browser.sent.slice(noted.get(browser) ?? 0))
      seen.note({ desk: id, host: new URL(url).hostname, kind: 'reached' })
    noted.set(browser, browser.sent.length)
  }

  const kindNow = (id: DeskId) => (id === SHARED_DESK || !kindOf ? 'browser' : kindOf(id))
  const refusal = (id: DeskId): string | null => {
    if (closed) return 'Score is closing.'
    if (id === SHARED_DESK && !sharedOn()) return SHARED_OFF
    return kindNow(id) === null ? TURNED_OFF : null
  }
  const having = (path: string, socket: 'rfb' | 'control') => {
    const found = [...on.values()].find(({ paths }) => paths[socket] === path)
    if (!found) throw new DeskError('This screen is off.')
    return found
  }

  return {
    browserOf: (id) => on.get(id)?.browser ?? null,
    hosts: {
      list(id) {
        noteSent(id)
        return seen.list(id)
      },
      forget: (id) => seen.forget(id),
    },
    connect(path) {
      const { paths, browser, programs } = having(path, 'control')
      return paths.kind === 'desktop' ? connectFakeDesktop(browser, programs) : browser.connect()
    },
    screen: (path) => connectFakeScreen(having(path, 'rfb').browser),
    keeper({ proxy }) {
      const starting = new Map<DeskId, Promise<DeskPaths>>()
      let made = 0
      const crashed = new Map<DeskId, string>()
      async function start(id: DeskId): Promise<DeskPaths> {
        if (folder === null)
          chmodSync((folder = mkdtempSync(join(tmpdir(), 'score-desks-'))), 0o700)
        const n = ++made
        crashed.delete(id)
        const at = (name: string) => join(folder!, `${n}.${name}`)
        const kind = kindNow(id)
        if (kind === null) throw new DeskError(TURNED_OFF)
        const paths = {
          ...{ kind, folder, rfb: at('rfb'), control: at('control'), proxy: at('proxy') },
        }
        const server = createServer((line) => line.destroy())
        await new Promise<void>((resolve, reject) => {
          server.once('error', reject)
          server.listen(paths.rfb, resolve)
        })
        const browser = createFakeBrowser(webOf?.(id), kind === 'desktop' ? SCREEN : undefined)
        on.set(id, { paths, server, browser, programs: [] })
        return paths
      }
      async function stop(id: DeskId) {
        await starting.get(id)?.catch(() => undefined)
        const desk = on.get(id)
        noteSent(id)
        on.delete(id)
        if (desk) {
          desk.browser.end()
          desk.server.close()
          await proxy.close(id)
        }
        return 'gone' as const
      }
      return {
        state(id) {
          const reason = refusal(id)
          if (on.has(id)) return { state: 'running', reason: null }
          return { state: reason === null ? 'off' : 'unavailable', reason }
        },
        async open(id, signal) {
          signal.throwIfAborted()
          const known = on.get(id)
          if (known) return known.paths
          const reason = refusal(id)
          if (reason !== null) throw new DeskError(reason)
          let one = starting.get(id)
          if (!one) starting.set(id, (one = start(id).finally(() => starting.delete(id))))
          return one
        },
        pathsOf: (id) => on.get(id)?.paths ?? null,
        running: () => [...on.keys()],
        whyNot: (id) => (!closed && refusal(id) !== null ? 'switched_off' : null),
        used: () => undefined,
        async lost(id, why) {
          if (!on.has(id)) return
          crashed.set(id, why ?? DESKTOP_BROKE)
          await stop(id)
        },
        endedBecause: (id) => Promise.resolve(crashed.get(id) ?? null),
        stop,
        cleanUp: () => Promise.resolve(),
        tryAgain: () => undefined,
        async forget(id) {
          if (on.has(id)) throw new DeskError('Turn the browser off first.')
        },
        async close() {
          closed = true
          await Promise.all([...on.keys(), ...starting.keys()].map(stop))
          if (folder !== null) rmSync(folder, { recursive: true, force: true })
        },
      }
    },
  }
}
