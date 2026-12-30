import { hostname } from 'node:os'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { isIP } from 'node:net'
import type { Config } from './config.ts'
import type { ScoreDb } from './db/index.ts'
import { createAppWays, type AppWay, type AppWays, type OpenAppWays } from './desks/app-ways.ts'
import { fakeApp } from './desks/browser/fake-app.ts'
import { createDriverKeeper, type DriverKeeper } from './desks/desktop/driver/keeper.ts'
import { fakeDriver, noDriver } from './desks/desktop/driver/made-up.ts'
import { createDeskUnits } from './desks/box/desk-units.ts'
import { DESKTOP_PROGRAMS } from './desks/box/desktop.ts'
import { DESK_PROGRAMS } from './desks/box/start.ts'
import { joinDesks, type DeskJoinDeps, type JoinedDesks } from './desks/desk-join.ts'
import { DESK_UNTESTED, probeDesk, probeDesktop, type DeskReady } from './desks/desk-probe.ts'
import { clearAway, dropPrograms } from './desks/desk-folder.ts'
import { createDeskStore } from './desks/desk-store.ts'
import { askToEnd, createDesks, SHARED_OFF, type DeskKeeper } from './desks/desks.ts'
import { createFakeDesks } from './desks/fake-desks.ts'
import { createDeskProxy } from './desks/proxy/desk-proxy.ts'
import { createSeenHosts, type SeenHost, type SeenHosts } from './desks/proxy/seen-hosts.ts'
import type { DeskScreens } from './desks/screen-port.ts'
import { DeskError, SHARED_DESK, type DeskId, type ScreenKind } from './desks/types.ts'
import { removedAgents, sharedBrowserIsOn } from './domain/shared-browser.ts'
import { isCodingId, ownAgentIds } from './engines/engine-of.ts'
import { ownScreen } from './engines/own-screens.ts'
import { isInstallationId } from './installation-identity.ts'
import { canonicalHost } from './net/checked-connect.ts'
import { NODE_DEPS } from './net/pinned-deps.ts'
import { pdeathsigSupport } from './runtimes/coding/pdeathsig-exec.ts'
import { realRunTool } from './runtimes/coding/unit-systemd-types.ts'
import type { DeskPart } from './runtimes/score/browser-desks.ts'
import { findBwrap } from './runtimes/confine/find-bwrap.ts'
import { localPrograms } from './runtimes/confine/open-bound.ts'
import { inTime } from './runtimes/score/sandbox/docker-client.ts'
import { realProcesses } from './runtimes/score/sandbox/local-ending.ts'
import { startHeld } from './runtimes/score/sandbox/start-process.ts'
import type { Clock } from './runtimes/score/types.ts'
import type { MakeDeskPart } from './start-server-score-tools.ts'
import { certificateNames } from './tls-names.ts'
import { deskFolders, noteDeskBase, workspaceBase } from './workspace/base.ts'
import { forbiddenForms } from './workspace/policy.ts'
import { rootPolicyFor } from './workspace/root-policy.ts'

// The only place that makes the screens of Score's own agents: their boxes, the way out of them, Score's lines to their
// browsers and who drives them (RT.R6-8, invariant R6-8b). Making them starts nothing: a desk starts when its agent, or for
// the shared browser a person, opens it.

export interface ServerDesks {
  /** For the tools alone. */
  make: MakeDeskPart
  /** For the port alone. */
  screens: DeskScreens
  /** For the coding agents' screens alone (decision 249): what such a desk reaches is its one app. */
  apps: AppDesks
  /** The program that operates a Linux desktop. Only the route that a person presses gets it (decision 264). */
  driver: DriverKeeper
  /** For the page: which are on, and what each reached since Score started. */
  running(this: void): DeskId[]
  reached(this: void, id: DeskId): SeenHost[]
  /** After three crashes: a person wants it once more. It starts when it is needed. */
  tryAgain(this: void, id: DeskId): void
  /** These desktops go off now, whatever happens on them, and no desk keeps a copy of what operates one. */
  stopDesktops(this: void, ids: readonly DeskId[]): Promise<void>
  /** The shared browser goes off now. */
  stopShared(): Promise<void>
  /** "Forget this browser". False: nobody could see that all of it ended, so nothing was deleted. */
  forgetShared(): Promise<boolean>
  /** An agent was removed: its screen goes off, and what its browser kept is deleted. */
  removed(this: void, agentId: string): void
  close(): Promise<void>
}

export interface AppDesks {
  part: DeskPart
  lend(this: void, desk: DeskId, app: AppWay): void
  /** The turn is over: the desk goes off, and all it kept is deleted. */
  end(this: void, desk: DeskId): Promise<void>
}

export interface ServerDeskDeps {
  config: Config
  db: ScoreDb
  /** Null: nobody knows whose desks these would be, so none starts. */
  installationId: string | null
  /** Tests: this computer's programs are made up, so no real desk is looked for or started. */
  madeUp: boolean
  clock?: Clock | undefined
  /** Tests: desks of their own under the same rules. */
  kind?: DeskKind
  onError(this: void, error: unknown): void
  /** For the server's log: hosts and Score's own words. */
  onNote(this: void, text: string): void
}

/** A probe that said no is asked again when somebody looks, but not more often. */
const AGAIN_MS = 30_000
const LOOK_MS = 10_000
const NOBODYS = 'Score doesn’t know yet which installation this is, so no screen starts.'
const NOT_HERE = 'Score can’t give its agents a screen with a browser here.'
const realClock: Clock = {
  now: Date.now,
  sleep: (ms, signal) => wait(ms, undefined, { signal }),
}

export type DeskKind = Pick<DeskJoinDeps, 'keeper' | 'proxy' | 'connect' | 'viewer'> & {
  unready(kind: ScreenKind): string | null
  /** Before the first desk. */
  begin(cleanUp: () => Promise<void>): Promise<void>
  look(): Promise<void>
  /** Left out: there is none to get here. */
  driver?: DriverKeeper
  /** Which hosts were reached; without a way out there are none. */
  hosts?: Pick<SeenHosts, 'list' | 'forget'>
}

export function buildDesks(deps: ServerDeskDeps): ServerDesks {
  const { config, db, installationId, onError, clock = realClock } = deps
  const sharedOn = () => sharedBrowserIsOn(db.sqlite)
  const kindOf = (id: DeskId): ScreenKind | null => ownScreen(db.sqlite, id)
  const apps: OpenAppWays = createAppWays((id) => isCodingId(db.sqlite, id))
  const kind =
    deps.kind ??
    (config.mode === 'fake'
      ? fakeKind(sharedOn, apps, kindOf)
      : deps.madeUp || !isInstallationId(installationId)
        ? noKind(deps.madeUp ? NOT_HERE : NOBODYS)
        : liveKind({ ...deps, clock, sharedOn, installationId, kindOf }))
  const nameOf = (id: string): string =>
    String(
      db.sqlite.prepare('SELECT name FROM agent_profiles WHERE id = ?').get(id)?.['name'] ?? id,
    )
  const joined: JoinedDesks = joinDesks({ db, clock, apps, nameOf, onError, ...kind })
  const { keeper, screens } = joined

  /** Everything a desk ever kept, beside each folder that was ever the base. */
  const forgetFolders = (id: DeskId): void => {
    if (config.mode === 'fake') return
    for (const folder of deskFolders(config, db)) clearAway(join(folder, id))
  }
  const stopped = async (id: DeskId): Promise<boolean> => {
    if ((await keeper.stop(id)) !== 'gone') return false
    keeper.tryAgain(id)
    return keeper.state(id).state !== 'running'
  }

  const driver = kind.driver ?? noDriver(NOT_HERE)
  return {
    ...{ screens, driver },
    apps: {
      part: joined.appPart((desk) => kind.unready(desk === 'desktop' ? desk : 'browser')),
      lend: (desk, app) => apps.lend(desk, app),
      async end(desk) {
        if (await stopped(desk)) forgetFolders(desk)
        // Last: until then a person may be at its screen, and it must not reach the web instead.
        apps.lend(desk, null)
      },
    },
    running: () => keeper.running(),
    reached: (id) => kind.hosts?.list(id) ?? [],
    tryAgain: (id) => keeper.tryAgain(id),
    make: (questions) => {
      const part = joined.part(
        questions,
        (desk) =>
          kind.unready(desk === 'desktop' ? desk : 'browser') ??
          (desk === 'shared' && !sharedOn() ? SHARED_OFF : null),
      )
      return {
        ...part,
        look: () => kind.look(),
        cleanUp: () =>
          kind.begin(async () => {
            await keeper.cleanUp()
            // A removal that a crash cut off, or that couldn't see its desk end.
            // A coding agent's is for one turn, and every turn has ended.
            const over = ownAgentIds(db.sqlite).filter((id) => isCodingId(db.sqlite, id))
            for (const id of new Set([...removedAgents(db.sqlite), ...over]))
              if (await stopped(id)) forgetFolders(id)
          }),
      }
    },
    async stopDesktops(ids) {
      // One that fails must not keep the others on.
      await Promise.all(ids.map((id) => stopped(id).catch(onError)))
      if (config.mode !== 'fake') dropPrograms(deskFolders(config, db), keeper.running())
    },
    async stopShared() {
      await stopped(SHARED_DESK)
    },
    async forgetShared() {
      if (!(await stopped(SHARED_DESK))) return false
      try {
        await keeper.forget(SHARED_DESK)
      } catch (error) {
        if (error instanceof DeskError) return false
        throw error
      }
      forgetFolders(SHARED_DESK)
      kind.hosts?.forget(SHARED_DESK)
      return true
    },
    removed(agentId) {
      joined.agentGone(agentId)
      if (agentId === SHARED_DESK) return
      stopped(agentId)
        .then((gone) => {
          kind.hosts?.forget(agentId)
          if (gone) forgetFolders(agentId)
        })
        .catch(onError)
    },
    async close() {
      await driver.close()
      await joined.close()
    },
  }
}

const NO_PROXY = { listen: () => Promise.resolve(), close: () => Promise.resolve() }
const nothing = () => Promise.resolve()

/** Fake mode: no process, no connection and no lookup. */
function fakeKind(
  sharedOn: () => boolean,
  apps: AppWays,
  kindOf: (id: DeskId) => ScreenKind | null,
): DeskKind {
  const webOf = (id: DeskId) => {
    const site = apps.siteOf(id)
    return site === null ? undefined : fakeApp(site)
  }
  const { keeper, connect, screen, hosts } = createFakeDesks({ sharedOn, webOf, kindOf })
  const driver = fakeDriver()
  return {
    ...{ keeper, connect, hosts, proxy: () => NO_PROXY, viewer: { connect: screen } },
    unready: (kind) => (kind === 'desktop' ? driver.problem() : null),
    ...{ driver, begin: (cleanUp) => cleanUp(), look: nothing },
  }
}

function noKind(reason: string): DeskKind {
  const keeper = (): DeskKeeper => ({
    state: () => ({ state: 'unavailable', reason }),
    open: () => Promise.reject(new DeskError(reason)),
    ...{ pathsOf: () => null, used: () => undefined, tryAgain: () => undefined },
    ...{ running: () => [], whyNot: () => 'not_ready' as const },
    ...{ lost: nothing, endedBecause: () => Promise.resolve(null) },
    // Nothing is known of what an earlier start left, so nothing may be deleted.
    stop: () => Promise.resolve('unconfirmed'),
    ...{ close: nothing, cleanUp: nothing, forget: nothing },
  })
  const driver = noDriver(reason)
  return {
    driver,
    keeper,
    proxy: () => NO_PROXY,
    unready: () => reason,
    begin: nothing,
    look: nothing,
  }
}

/** Names and addresses under which a person reaches this Score. */
export function ownHostsOf({ remote, host }: Config): string[] {
  const named = [
    ...(remote?.origins ?? []).map((origin) => new URL(origin).hostname),
    ...(remote?.tlsNamesDir ? certificateNames(remote.tlsNamesDir) : []),
    ...(isIP(host) > 0 && !/^(0\.0\.0\.0|::(ffff:0:0)?)$/.test(host) ? [host] : []),
    hostname(),
  ]
  return [...new Set(named.filter((name) => canonicalHost(name) !== null))]
}

function liveKind(
  deps: ServerDeskDeps & {
    clock: Clock
    installationId: string
    sharedOn: () => boolean
    kindOf: (id: DeskId) => ScreenKind | null
  },
): DeskKind {
  const { config, db, clock, onError, onNote } = deps
  const runtimeDir = process.env.XDG_RUNTIME_DIR
  const units = createDeskUnits(realRunTool, deps.installationId, runtimeDir)
  const { node } = localPrograms()
  const programs = { node, ...DESK_PROGRAMS }
  const desktop = { node, ...DESKTOP_PROGRAMS }
  const driver = createDriverKeeper({ home: config.home, onError })
  const bwrap = () => findBwrap()
  const python = () => pdeathsigSupport().python
  /** Filled before the first desk; until then `probed` says no. */
  const forbidden: string[] = []
  let probed: Record<ScreenKind, DeskReady> = { browser: DESK_UNTESTED, desktop: DESK_UNTESTED }
  let probedAt = -Infinity
  let probing: Promise<void> | null = null

  const probe = (): Promise<void> => {
    probing ??= units
      .test()
      .then(async () => {
        const { ready: limited } = units
        const common = { home: config.home, runtimeDir, forbidden, bwrap, python, limited }
        const [browser, linux] = await Promise.all([
          probeDesk({ ...common, programs }),
          probeDesktop({ ...common, programs: desktop, noDriver: null }),
        ])
        probed = { browser, desktop: linux }
      })
      .catch(onError)
      .finally(() => {
        probedAt = clock.now()
        probing = null
      })
    return probing
  }
  /** The driver comes and goes by a press; all else is as the last probe found it. */
  const readyOf = (kind: ScreenKind): DeskReady => {
    const reason = kind === 'desktop' ? driver.problem() : null
    return reason === null ? probed[kind] : { ready: false, reason }
  }
  const seenHosts = createSeenHosts({ now: clock.now, log: onNote })

  return {
    hosts: seenHosts,
    keeper: (parts) =>
      createDesks({
        ...{ ...parts, units, programs, bwrap, python, forbidden, clock, askToEnd },
        ...{ start: startHeld, processes: realProcesses, log: onNote },
        store: createDeskStore(db, clock.now, realProcesses.bootId),
        base() {
          const { base } = workspaceBase(config, db)
          noteDeskBase(db, base)
          return base
        },
        ...{ desktop, kindOf: deps.kindOf },
        ...{ probed: readyOf, giveDriver: driver.give },
        // The owner's word of 2026-12-23: also without Chrome's own sandbox. The person still turns it on.
        ...{ sharedAllowed: () => true, sharedOn: deps.sharedOn },
      }),
    proxy(parts) {
      const proxy = createDeskProxy({ ...parts, net: NODE_DEPS, ownHosts: ownHostsOf(config) })
      proxy.onHost((event) => seenHosts.note(event))
      return proxy
    },
    driver,
    unready: (kind) => readyOf(kind).reason,
    async begin(cleanUp) {
      forbidden.push(...(await forbiddenForms(rootPolicyFor(config))))
      const waits =
        db.sqlite.prepare('SELECT 1 FROM score_desks WHERE gone_at IS NULL LIMIT 1').get() !==
        undefined
      // Without a row nothing of an earlier server runs on, so the start waits for nothing.
      const cleaned = cleanUp()
      void cleaned.then(probe).catch(onError)
      if (waits) await cleaned
    },
    async look() {
      if ((probed.browser.ready && probed.desktop.ready) || forbidden.length === 0) return
      if (probing || clock.now() - probedAt > AGAIN_MS) await inTime(clock, probe(), LOOK_MS)
    },
  }
}
