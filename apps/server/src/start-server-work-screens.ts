import { join } from 'node:path'
import { homeSealer } from './auth/sealing.ts'
import type { Config } from './config.ts'
import type { ScoreDb } from './db/index.ts'
import { APP, createDeskUnits, type UnitKind } from './desks/box/desk-units.ts'
import { isInstallationId } from './installation-identity.ts'
import type { Ingest } from './hub/ingest.ts'
import type { MediaStore } from './media/store.ts'
import { redactKeys } from './redact-keys.ts'
import { pdeathsigSupport } from './runtimes/coding/pdeathsig-exec.ts'
import type { CodingRuntime } from './runtimes/coding/service.ts'
import { realRunTool } from './runtimes/coding/unit-systemd-types.ts'
import { findBwrap } from './runtimes/confine/find-bwrap.ts'
import { localPrograms } from './runtimes/confine/open-bound.ts'
import { realProcesses } from './runtimes/score/sandbox/local-ending.ts'
import { startHeld } from './runtimes/score/sandbox/start-process.ts'
import { toolText } from './runtimes/score/tools/tool-text.ts'
import type { Clock } from './runtimes/score/types.ts'
import type { ServerDesks } from './start-server-desks.ts'
import { realClock } from './start-server-score.ts'
import { appDisk, type AppDisk } from './work-apps/disk-watch.ts'
import { fakeWorkApps } from './work-apps/fake-apps.ts'
import { createWorkApps } from './work-apps/keeper.ts'
import { appMemory, isTooSmall, needsGb, type AppMemory } from './work-apps/memory.ts'
import { appSeals, createAppRuns, type AppSeals } from './work-apps/store.ts'
import { findPostgres, type Postgres } from './work-apps/postgres.ts'
import { createWorkScreens, keepsDatabase } from './work-apps/turn-screens.ts'
import { AppError, type WorkApps } from './work-apps/types.ts'
import { noteDeskBase, workspaceBase } from './workspace/base.ts'
import { forbiddenForms } from './workspace/policy.ts'
import { rootPolicyFor } from './workspace/root-policy.ts'

// The only place that makes the screens of coding agents and what runs the apps they look at (decisions 249 and 250). Making them
// starts nothing: an app starts when an agent that may look opens a page of it.

export interface WorkScreenDeps {
  config: Config
  db: ScoreDb
  ingest: Ingest
  media: MediaStore
  desks: Pick<ServerDesks, 'apps'>
  coding: Pick<CodingRuntime, 'screens'>
  installationId: string | null
  madeUp: boolean
  clock?: Clock | undefined
  /** Only tests bring their own. */
  apps?: WorkApps
  onError(this: void, error: unknown): void
}

const AGAIN_MS = 30_000
const NOBODYS = 'Score doesn’t know yet which installation this is, so no app starts.'
const NOT_HERE = 'Score can’t run apps for its agents here.'
const LOOKING = 'Score is still looking at what works on this computer. Try again in a moment.'
const NO_LIMITS =
  'This computer can’t limit how much memory an app takes, so Score doesn’t start one. Look at “systemctl --user status”.'

/** Ends what an earlier server left, before any turn; the turns get their screens from `coding.screens`. */
export async function buildWorkScreens(deps: WorkScreenDeps): Promise<Pick<WorkApps, 'close'>> {
  const { config, db, ingest, media, desks, coding, installationId, onError } = deps
  const { clock = realClock } = deps
  const sealer = homeSealer(config.home)
  const seals = appSeals(() => sealer)
  const apps =
    deps.apps ??
    (config.mode === 'fake'
      ? fakeWorkApps()
      : deps.madeUp || !isInstallationId(installationId)
        ? noApps(deps.madeUp ? NOT_HERE : NOBODYS)
        : liveApps({ ...deps, clock, installationId, seals }))
  await apps.cleanUp().catch(onError)
  // A goal that is over needs its database no more, and one whose copy is gone can't use it.
  const tidy = () => apps.tidy((goalId) => db.read((sqlite) => keepsDatabase(sqlite, goalId)))
  const quiet = ingest.onCommitted((events) =>
    events.some(({ type }) => type === 'goal.changed') ? tidy().catch(onError) : undefined,
  )
  coding.screens = createWorkScreens({
    ...{ db, ingest, media, desks: desks.apps, apps, seals, clock },
    toolText: (bytes) => toolText(bytes, redactKeys),
  })
  await tidy().catch(onError)
  return {
    close() {
      quiet()
      return apps.close()
    },
  }
}

const nothing = () => Promise.resolve()
const noApps = (reason: string): WorkApps => ({
  unready: () => reason,
  needsPostgres: () => null,
  hasRoom: () => Promise.resolve(true),
  start: () => Promise.reject(new AppError(reason)),
  ...{ tidy: nothing, cleanUp: nothing, close: nothing },
})

export function liveApps(
  deps: Pick<WorkScreenDeps, 'config' | 'db' | 'onError'> & {
    clock: Clock
    installationId: string
    seals: AppSeals
    /** Only tests have PostgreSQL elsewhere than the system. */
    postgres?: (() => Postgres | null) | undefined
    disk?: AppDisk
    /** Only tests have a smaller box. */
    unit?: UnitKind | undefined
    memory?: AppMemory
  },
): WorkApps {
  const { config, db, clock, seals, onError } = deps
  const { now } = clock
  const { XDG_RUNTIME_DIR } = process.env
  const { unit: kind = APP, memory = appMemory } = deps
  const units = createDeskUnits(realRunTool, deps.installationId, XDG_RUNTIME_DIR, kind)
  /** Filled before the first app; until then `unready` says no. */
  const forbidden: string[] = []
  let tested: number | null = null
  let testing = false
  const test = () => {
    if (testing) return
    testing = true
    units
      .test()
      .catch(onError)
      .finally(() => {
        testing = false
        tested = now()
      })
  }
  const live = createWorkApps({
    ...{ units, clock, seals, forbidden, onError, processes: realProcesses },
    ...{ start: startHeld, bwrap: () => findBwrap(), python: () => pdeathsigSupport().python },
    node: localPrograms().node,
    runs: createAppRuns(db, now, realProcesses.bootId),
    disk: deps.disk ?? appDisk,
    ...{ memory, shareGb: kind.memoryGb },
    postgres: deps.postgres ?? (() => findPostgres()),
    valuesOf: (setting) => seals.open(setting),
    desks() {
      const { base } = workspaceBase(config, db)
      noteDeskBase(db, base)
      return join(base, 'desks')
    },
    unready() {
      if (isTooSmall(memory, kind.memoryGb))
        return `This computer has too little memory: an app needs ${needsGb(kind.memoryGb)} GB, with what stays for other programs.`
      if (forbidden.length === 0) return LOOKING
      if (units.ready()) return null
      if (tested === null || now() - tested > AGAIN_MS) test()
      return tested === null ? LOOKING : NO_LIMITS
    },
  })
  return {
    ...live,
    async cleanUp() {
      await live.cleanUp()
      // Only now: the clean-up ends every unit with these names, so also the one this look is made with.
      forbidden.push(...(await forbiddenForms(rootPolicyFor(config))))
      test()
    },
  }
}
