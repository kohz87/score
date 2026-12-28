import { join } from 'node:path'
import { homeSealer } from './auth/sealing.ts'
import type { Config } from './config.ts'
import type { ScoreDb } from './db/index.ts'
import { APP, createDeskUnits } from './desks/box/desk-units.ts'
import { isInstallationId } from './installation-identity.ts'
import type { Ingest } from './hub/ingest.ts'
import type { MediaStore } from './media/store.ts'
import { redactKeys } from './redact-keys.ts'
import { pdeathsigSupport } from './runtimes/coding/pdeathsig-exec.ts'
import type { CodingRuntime } from './runtimes/coding/service.ts'
import { realRunTool } from './runtimes/coding/unit-systemd-types.ts'
import { findBwrap } from './runtimes/confine/find-bwrap.ts'
import { localPrograms } from './runtimes/confine/open-bound.ts'
import { createDiskGuard } from './runtimes/score/sandbox/disk-guard.ts'
import { realProcesses } from './runtimes/score/sandbox/local-ending.ts'
import { startHeld } from './runtimes/score/sandbox/start-process.ts'
import { toolText } from './runtimes/score/tools/tool-text.ts'
import type { Clock } from './runtimes/score/types.ts'
import type { ServerDesks } from './start-server-desks.ts'
import { realClock } from './start-server-score.ts'
import { fakeWorkApps } from './work-apps/fake-apps.ts'
import { createWorkApps } from './work-apps/keeper.ts'
import { appSeals, createAppRuns, type AppSeals } from './work-apps/store.ts'
import { createWorkScreens } from './work-apps/turn-screens.ts'
import { AppError, type WorkApps } from './work-apps/types.ts'
import { noteDeskBase, workspaceBase } from './workspace/base.ts'
import { forbiddenForms } from './workspace/policy.ts'
import { rootPolicyFor } from './workspace/root-policy.ts'

// The only place that makes the screens of coding agents and what runs the apps they look at (decisions 248 and 249). Making them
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
  onError(this: void, error: unknown): void
}

/** What an app may keep beside its copy. */
const OWN_MAX_BYTES = 2 * 1024 ** 3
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
    config.mode === 'fake'
      ? fakeWorkApps()
      : deps.madeUp || !isInstallationId(installationId)
        ? noApps(deps.madeUp ? NOT_HERE : NOBODYS)
        : liveApps({ ...deps, clock, installationId, seals })
  await apps.cleanUp().catch(onError)
  coding.screens = createWorkScreens({
    ...{ db, ingest, media, desks: desks.apps, apps, seals, clock },
    toolText: (bytes) => toolText(bytes, redactKeys),
  })
  return apps
}

const nothing = () => Promise.resolve()
const noApps = (reason: string): WorkApps => ({
  unready: () => reason,
  start: () => Promise.reject(new AppError(reason)),
  ...{ cleanUp: nothing, close: nothing },
})

export function liveApps(
  deps: WorkScreenDeps & { clock: Clock; installationId: string; seals: AppSeals },
): WorkApps {
  const { config, db, clock, seals, onError } = deps
  const { now } = clock
  const units = createDeskUnits(realRunTool, deps.installationId, process.env.XDG_RUNTIME_DIR, APP)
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
    guard: createDiskGuard({ clock, onError, maxBytes: OWN_MAX_BYTES }),
    valuesOf: (setting) => seals.open(setting),
    desks() {
      const { base } = workspaceBase(config, db)
      noteDeskBase(db, base)
      return join(base, 'desks')
    },
    unready() {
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
