import { join } from 'node:path'
import type { Sealer } from './auth/sealing.ts'
import type { Config } from './config.ts'
import { APPROVE, createKeeper, type ProgramKeeper } from './connector-programs/keeper.ts'
import { createProgramMaker, type ProgramMaker } from './connector-programs/maker.ts'
import {
  createCheck,
  createConnectorPrograms,
  storeTools,
  type ConnectorPrograms,
} from './connector-programs/programs.ts'
import { createProgramRuns, programRow, programSeals } from './connector-programs/store.ts'
import { ProgramError } from './connector-programs/types.ts'
import { programPlace } from './connector-programs/place.ts'
import type { ScoreDb } from './db/index.ts'
import { CONNECTOR, createDeskUnits } from './desks/box/desk-units.ts'
import { createDeskProxy } from './desks/proxy/desk-proxy.ts'
import {
  createFakeProgramKeeper,
  FAKE_PROGRAM_TOOLS,
  fakeProgramMaker,
} from './fake/connector-programs.ts'
import { isInstallationId } from './installation-identity.ts'
import { NODE_DEPS } from './net/pinned-deps.ts'
import { pdeathsigSupport } from './runtimes/coding/pdeathsig-exec.ts'
import { realRunTool } from './runtimes/coding/unit-systemd-types.ts'
import { findBwrap } from './runtimes/confine/find-bwrap.ts'
import { localPrograms } from './runtimes/confine/open-bound.ts'
import { createDiskGuard } from './runtimes/score/sandbox/disk-guard.ts'
import { realProcesses } from './runtimes/score/sandbox/local-ending.ts'
import { startHeld } from './runtimes/score/sandbox/start-process.ts'
import type { Clock } from './runtimes/score/types.ts'
import { ownHostsOf } from './start-server-desks.ts'
import { noteDeskBase, workspaceBase } from './workspace/base.ts'
import { checkRoot, forbiddenForms } from './workspace/policy.ts'
import { rootPolicyFor } from './workspace/root-policy.ts'

// The only place that makes what runs connectors that are programs on this computer (RT.R3-11). Making it starts nothing: a
// program starts when a tool of it is needed.

export interface ServerProgramDeps {
  config: Config
  db: ScoreDb
  clock: Clock
  sealer(this: void): Sealer
  /** Null: nobody knows whose programs these would be, so none starts. */
  installationId: string | null
  /** Tests: this computer's programs are made up, so none is looked for or started. */
  madeUp: boolean
  onError(this: void, error: unknown): void
}

/** What one may keep in its own folder. */
const OWN_MAX_BYTES = 1024 ** 3
const AGAIN_MS = 30_000
const NOBODYS = 'Score doesn’t know yet which installation this is, so no program starts.'
const NOT_HERE = 'Score can’t run programs here.'
const LOOKING = 'Score is still looking at what works on this computer. Try again in a moment.'
const NO_LIMITS =
  'This computer can’t limit how much memory a program takes, so Score doesn’t start one. Look at “systemctl --user status”.'

interface Kind {
  keeper: ProgramKeeper
  maker: ProgramMaker
  folder(this: void, path: string): Promise<string>
}

export function buildConnectorPrograms(deps: ServerProgramDeps): ConnectorPrograms {
  const { config, db, clock, installationId, onError } = deps
  const seals = programSeals(deps.sealer)
  const { now } = clock
  const listed = storeTools({ db, seals, now })
  const policy = rootPolicyFor(config, db)
  const folder = async (path: string): Promise<string> => {
    const checked = await checkRoot(path, policy)
    if (!checked.ok) throw new ProgramError(`${path}: ${checked.reason}`)
    return checked.real
  }
  const kind = ((): Kind => {
    if (config.mode === 'fake') return fakeKind(db, listed)
    if (deps.madeUp || !isInstallationId(installationId))
      return { ...noKind(deps.madeUp ? NOT_HERE : NOBODYS), folder }
    return { ...liveKind({ ...deps, installationId, seals, listed, folder }), folder }
  })()
  return createConnectorPrograms({
    ...{ db, seals, now, onError, ...kind },
    base() {
      const { base } = workspaceBase(config, db)
      if (config.mode !== 'fake') noteDeskBase(db, base)
      return join(base, 'desks')
    },
  })
}

type Listed = ReturnType<typeof storeTools>

/** Fake mode: no process, no file and no connection. */
function fakeKind(db: ScoreDb, listed: Listed): Kind {
  const keeper = createFakeProgramKeeper((id) => {
    const row = programRow(db.sqlite, id)
    if (!row?.approved) throw new ProgramError(APPROVE)
    listed(row, [...FAKE_PROGRAM_TOOLS])
  })
  return { keeper, maker: fakeProgramMaker, folder: (path) => Promise.resolve(path) }
}

function noKind(reason: string): Omit<Kind, 'folder'> {
  const no = () => Promise.reject(new ProgramError(reason))
  const nothing = () => Promise.resolve()
  return {
    keeper: {
      ...{ call: no, list: no, alone: no, tryAgain: () => undefined },
      state: () => ({ running: false, problem: reason, said: '' }),
      // Nothing is known of what an earlier start left, so nothing may be deleted.
      ...{ stop: () => Promise.resolve(false), cleanUp: nothing, close: nothing },
    },
    maker: { code: no, fetch: no, other: no, tidy: nothing, forget: nothing },
  }
}

function liveKind(
  deps: ServerProgramDeps & {
    installationId: string
    seals: ReturnType<typeof programSeals>
    listed: Listed
    folder: Kind['folder']
  },
): Omit<Kind, 'folder'> {
  const { config, db, clock, seals, listed, folder, onError } = deps
  const { now } = clock
  const { node } = localPrograms()
  const runtimeDir = process.env.XDG_RUNTIME_DIR
  const units = createDeskUnits(realRunTool, deps.installationId, runtimeDir, CONNECTOR)
  /** Filled before the first program; until then `unready` says no. */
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
  const unready = (): string | null => {
    if (forbidden.length === 0) return LOOKING
    if (units.ready()) return null
    if (tested === null || now() - tested > AGAIN_MS) test()
    return tested === null ? LOOKING : NO_LIMITS
  }
  const proxy = createDeskProxy({
    ...{ net: NODE_DEPS, ownHosts: ownHostsOf(config), now },
    // Public addresses alone, and only the two ports of the web.
    ...{ allowPort: () => false, asked: () => true },
  })
  const check = createCheck({ db, seals, folder, now, maker: () => maker })
  const live = createKeeper({
    ...{ db, units, clock, unready, listed, proxy, forbidden, node, processes: realProcesses },
    runs: createProgramRuns(db, now, realProcesses.bootId),
    guard: createDiskGuard({ clock, onError, maxBytes: OWN_MAX_BYTES }),
    ...{ start: startHeld, bwrap: () => findBwrap(), python: () => pdeathsigSupport().python },
    async checked(row) {
      const starts = await check(row)
      const copied = row.code?.folder ?? null
      return { ...starts, code: copied && join(programPlace(row.base, row.id).top, copied) }
    },
  })
  const maker = createProgramMaker({ node, keeper: live })
  const keeper: ProgramKeeper = {
    ...live,
    async cleanUp() {
      forbidden.push(...(await forbiddenForms(rootPolicyFor(config))))
      test()
      await live.cleanUp()
    },
  }
  return { keeper, maker }
}
