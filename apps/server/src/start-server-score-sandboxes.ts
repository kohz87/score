import { existsSync } from 'node:fs'
import type { SandboxStatus } from '@score/contract'
import type { ScoreDb } from './db/index.ts'
import { isInstallationId } from './installation-identity.ts'
import { pdeathsigSupport } from './runtimes/coding/pdeathsig-exec.ts'
import { realRunTool, SYSTEMCTL, type RunTool } from './runtimes/coding/unit-systemd-types.ts'
import { findBwrap } from './runtimes/confine/find-bwrap.ts'
import { localPrograms } from './runtimes/confine/open-bound.ts'
import { confinementState, testConfinement } from './runtimes/confine/state.ts'
import { createFolderWatch, type FolderWatch } from './runtimes/score/made-files/watch.ts'
import { cleanUp } from './runtimes/score/sandbox/cleanup.ts'
import { createDiskGuard, WORKSPACE_MAX_GB } from './runtimes/score/sandbox/disk-guard.ts'
import { inTime, type StartDocker } from './runtimes/score/sandbox/docker-client.ts'
import { dockerProbe, type DockerProbe } from './runtimes/score/sandbox/docker-probe.ts'
import { createDockerSandbox } from './runtimes/score/sandbox/docker-run.ts'
import { createFakeSandbox } from './runtimes/score/sandbox/fake-sandbox.ts'
import { SANDBOX_IMAGE } from './runtimes/score/sandbox/image.ts'
import { cleanUpLocal } from './runtimes/score/sandbox/local-cleanup.ts'
import { realProcesses, type Processes } from './runtimes/score/sandbox/local-ending.ts'
import type { DockerSandbox } from './runtimes/score/sandbox/live-runs.ts'
import { createLocalSandbox } from './runtimes/score/sandbox/local-run.ts'
import { createLocalStore } from './runtimes/score/sandbox/local-store.ts'
import {
  createLocalUnits,
  localOffer,
  type LocalOffer,
} from './runtimes/score/sandbox/local-unit.ts'
import { createSandboxStore } from './runtimes/score/sandbox/sandbox-store.ts'
import {
  emptyClientFolder,
  findDocker,
  startHeld,
  startProcess,
  type StartHeld,
} from './runtimes/score/sandbox/start-process.ts'
import { fileProgram } from './runtimes/score/tools/file-script.ts'
import type { Sandbox } from './runtimes/score/tools/sandbox.ts'
import type { Place } from './runtimes/score/tools/types.ts'
import type { Clock } from './runtimes/score/types.ts'
import { checkRoot, forbiddenForms, type RootPolicy } from './workspace/policy.ts'

// Where the commands of Score's own agents run, as the server holds it (RT.R3-15): Docker, this computer, or fake mode's
// memory. What isn't known to work runs nothing.

export interface ScoreSandboxes {
  /** Runs in the sandbox of the call's place, and never in the other one instead. */
  sandbox: Sandbox
  stop: DockerSandbox['stop']
  stopCommand: DockerSandbox['stopCommand']
  /** Ends what an earlier server left, and then begins to look at what works here. Waits only for sandboxes with a row. */
  cleanUp(): Promise<void>
  /** Whether a call at this place would run now, by what was last seen. */
  ready(place: Place): boolean
  /** Before a turn: sees that the answer of `ready` isn't an old one. */
  look(place: Place, signal: AbortSignal): Promise<void>
  status(): Promise<SandboxStatus>
  localOffer(network: boolean): LocalOffer
  close(): void
}

/** What reaches this computer. Tests hand in made-up ones. */
export interface SandboxPrograms {
  startDocker: StartDocker
  findDocker(this: void): string | null
  startHeld: StartHeld
  processes: Processes
  runTool: RunTool
  /** `testConfinement` and its last results. */
  confine: { test: typeof testConfinement; state: typeof confinementState }
}
const REAL: SandboxPrograms = {
  startDocker: startProcess,
  findDocker: () => findDocker(),
  startHeld,
  processes: realProcesses,
  runTool: realRunTool,
  confine: { test: testConfinement, state: confinementState },
}

const STILL_LOOKING = 'Score is still looking at what an earlier start left.'
/** systemd didn't list its units in the time the start waits for that. The questions go on, and an answer makes it ready. */
const NO_LIST =
  'This computer’s systemd doesn’t tell Score what an earlier start left, so no command runs here. Look at “systemctl --user status”, or restart the computer. Score goes on asking.'
/** Without desks. With them `buildScoreTools` says how they are. */
const DESK = { ready: false, reason: 'Score can’t give its agents a screen with a browser here.' }
const UNRESOLVED = 'Score doesn’t know yet which installation this is, so no command runs.'
/** A turn and a page don't wait longer for Docker. The answer still counts when it comes later. */
const LOOK_MS = 10_000

const isDesk = (kind: Place['sandbox']): kind is 'desk' | 'shared-desk' =>
  kind === 'desk' || kind === 'shared-desk'

export function fakeSandboxes(clock: Clock, watch?: FolderWatch): ScoreSandboxes {
  const sandbox = createFakeSandbox(clock, watch)
  const ready = { ready: true, reason: null }
  return {
    sandbox,
    stop: (runId) => sandbox.stop(runId),
    stopCommand: (codeCommandId) => sandbox.stopCommand(codeCommandId),
    cleanUp: () => Promise.resolve(),
    ready: ({ sandbox }) => !isDesk(sandbox),
    look: () => Promise.resolve(),
    status: () => Promise.resolve({ docker: ready, local: { ...ready, note: null }, desk: DESK }),
    localOffer: () => ({ ready: true, note: null }),
    close: () => undefined,
  }
}

export interface LiveSandboxDeps {
  db: ScoreDb
  home: string
  /** Null while nobody knows whose containers these would be: then nothing is removed and nothing runs. */
  installationId: string | null
  policy: RootPolicy
  clock: Clock
  /** Of a folder that commands run in; 5 when nobody chose. */
  workspaceMaxGb?: number | undefined
  programs?: SandboxPrograms | undefined
  onError(this: void, error: unknown): void
}

export function liveSandboxes(deps: LiveSandboxDeps): ScoreSandboxes {
  const { db, home, installationId, policy, clock, onError, programs = REAL } = deps
  const closed = new AbortController()
  const watch = createFolderWatch({ db, clock, onError })
  const maxBytes = (deps.workspaceMaxGb ?? WORKSPACE_MAX_GB) * 1024 ** 3
  const guard = createDiskGuard({ clock, onError, maxBytes })
  const now = () => clock.now()
  let docker: DockerSandbox | null = null
  let local: DockerSandbox | null = null
  let limited = () => false
  let localListed = () => false
  let localWaited = false
  const known = isInstallationId(installationId)
  const notYet = { ready: false as const, reason: known ? STILL_LOOKING : UNRESOLVED }
  let dockerState: DockerProbe = notYet
  const probe = Promise.withResolvers<() => Promise<DockerProbe>>()
  const localTested = Promise.withResolvers<void>()

  const root = async (folder: string): Promise<string> => {
    const checked = await checkRoot(folder, policy)
    if (!checked.ok) throw new Error(checked.reason)
    return checked.real
  }
  const runIsOpen = (runId: string) =>
    db.sqlite
      .prepare(
        "SELECT 1 FROM runs WHERE id = ? AND runtime = 'score' AND status IN ('queued', 'running', 'waiting_for_approval')",
      )
      .get(runId) !== undefined
  const commandIsOpen = (codeCommandId: string) =>
    db.sqlite
      .prepare("SELECT 1 FROM code_commands WHERE id = ? AND state = 'running'")
      .get(codeCommandId) !== undefined

  const soon = (work: Promise<unknown>, signal: AbortSignal) =>
    inTime(clock, work, LOOK_MS, AbortSignal.any([signal, closed.signal]))
  /** Waits for a new answer only while the last one was "no". */
  const lookAtDocker = async (signal: AbortSignal): Promise<void> => {
    if (!known) return
    const asked = probe.promise
      .then((ask) => ask())
      .then((state) => void (dockerState = state), onError)
    if (!dockerState.ready) await soon(asked, signal)
  }
  const offer = (network: boolean): LocalOffer =>
    local === null || !localListed()
      ? localWaited
        ? { ready: false, reason: NO_LIST }
        : notYet
      : localOffer(programs.confine.state(), network, limited())

  async function cleanUpDocker(id: string): Promise<void> {
    const store = createSandboxStore(db, now)
    const client = {
      start: programs.startDocker,
      find: programs.findDocker,
      emptyFolder: emptyClientFolder(home),
      dockerHost: process.env.DOCKER_HOST,
      clock,
    }
    let listed = () => false
    const common = {
      ...client,
      installationId: id,
      image: () => SANDBOX_IMAGE,
      user: { uid: process.getuid!(), gid: process.getgid!() },
      leftoversListed: () => listed(),
    }
    docker = createDockerSandbox({
      ...common,
      store,
      checkRoot: root,
      runIsOpen,
      commandIsOpen,
      fileProgram,
      watch,
      guard,
    })
    // What a person's command left keeps no agent waiting.
    const waits = store.open().some(({ agentId }) => agentId !== undefined)
    const cleaned = cleanUp({ ...client, store, installationId: id, signal: closed.signal }).then(
      (answer) => {
        listed = answer.listed
        // The probe makes a container, which the clean-up would take for one that was left.
        probe.resolve(dockerProbe({ ...common, home }))
        void lookAtDocker(closed.signal)
      },
    )
    // A container starts only once its row is on disk, so without a row nothing of an earlier server ran on.
    if (waits) await cleaned
    else cleaned.catch(onError)
  }

  async function cleanUpHere(id: string): Promise<void> {
    const { processes, runTool, confine } = programs
    const store = createLocalStore(db, now, processes.bootId)
    const forbidden = await forbiddenForms(policy)
    const runtimeDir = process.env.XDG_RUNTIME_DIR
    const units = createLocalUnits(runTool, id, runtimeDir)
    limited = units.ready
    local = createLocalSandbox({
      ...{ start: programs.startHeld, confinement: confine.state, bwrap: () => findBwrap() },
      ...{ python: () => pdeathsigSupport().python, forbidden, programs: localPrograms() },
      ...{ checkRoot: root, runIsOpen, leftoversListed: () => localListed() },
      ...{ store, processes, units, clock, watch, guard },
    })
    const waits = store.open().length > 0
    const cleaned = cleanUpLocal({
      ...{ store, processes, clock, signal: closed.signal },
      units: runtimeDir && existsSync(SYSTEMCTL) ? units : null,
    }).then((answer) => {
      localListed = answer.listed
      localWaited = true
    })
    const tested = cleaned
      .then(() => units.test())
      .then(() => confine.test({ home, forbidden, runtimeDir }))
    void tested.catch(onError).then(localTested.resolve)
    if (waits) await cleaned
  }

  return {
    sandbox: {
      async run(request) {
        const { sandbox } = request.place
        // Commands and files never run at a desk.
        const chosen = isDesk(sandbox) ? null : { docker, local }[sandbox]
        return chosen ? chosen.run(request) : { kind: 'unavailable' }
      },
    },
    async stop(runId) {
      const ends = await Promise.all([docker, local].map((one) => one?.stop(runId) ?? 'stopped'))
      return ends.every((end) => end === 'stopped') ? 'stopped' : 'unconfirmed'
    },
    // It never runs anywhere but in Docker. Before the clean-up has begun there is none.
    stopCommand: async (codeCommandId) => (await docker?.stopCommand(codeCommandId)) ?? 'stopped',
    async cleanUp() {
      if (!isInstallationId(installationId)) return
      // Together, and neither keeps the other from working.
      const ends = await Promise.allSettled([
        cleanUpDocker(installationId),
        cleanUpHere(installationId),
      ])
      for (const end of ends) if (end.status === 'rejected') onError(end.reason)
    },
    ready: ({ sandbox, network }) =>
      !isDesk(sandbox) && (sandbox === 'docker' ? dockerState.ready : offer(network).ready),
    look: async ({ sandbox }, signal) => {
      if (isDesk(sandbox)) return
      if (sandbox === 'docker') await lookAtDocker(signal)
      else if (known) await soon(localTested.promise, signal)
    },
    async status() {
      await lookAtDocker(closed.signal)
      const here = offer(false)
      return {
        docker: { ready: dockerState.ready, reason: dockerState.ready ? null : dockerState.reason },
        local: here.ready
          ? { ready: true, reason: null, note: here.note }
          : { ready: false, reason: here.reason, note: null },
        desk: DESK,
      }
    },
    localOffer: offer,
    close() {
      closed.abort()
      watch.close()
      docker?.close()
      local?.close()
    },
  }
}
