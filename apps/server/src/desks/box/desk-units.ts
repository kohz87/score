import { totalmem } from 'node:os'
import { installation8, isInstallationId } from '../../installation-identity.ts'
import {
  ENV_BIN,
  SYSTEMCTL,
  SYSTEMD_RUN,
  type RunTool,
} from '../../runtimes/coding/unit-systemd-types.ts'
import type { LocalUnits } from '../../runtimes/score/sandbox/local-unit.ts'

// How much of this computer one desk, or one connector that is a program, may take: a scope of the user's systemd, as for a local command (`local-unit.ts`),
// with a name and limits of its own. Apps and desks have a common limit too, and are the first to end when the computer runs out of
// memory, so that they take nothing from what else runs here. The clean-up of local commands kills all units with *their* name.

export interface UnitKind {
  /** In its name. */
  mark: 'd' | 'c' | 'a' | 'b'
  says: string
  memoryGb: number
  tasks: number
  /** What it has together with all others in that slice, and how early the kernel ends it when memory runs out, up to 1000. */
  shared?: { slice: string; memoryGb(this: void): number; endsEarly: number }
  /** More for systemd to hold it to. */
  more?: readonly string[]
}
/** All apps and desks of every Score of this person together: never more than half of the computer's memory. */
export const sharedMemoryGb = (total: number): number =>
  Math.max(1, Math.floor(total / 2 / 1024 ** 3))
// Read again each time: a virtual computer can have less than when Score started.
const TOGETHER = { slice: 'scoreboxes.slice', memoryGb: () => sharedMemoryGb(totalmem()) }
const DESK: UnitKind = {
  ...{ mark: 'd', says: 'The screen of a Score agent', memoryGb: 3, tasks: 1024 },
  shared: { ...TOGETHER, endsEarly: 700 },
}
export const CONNECTOR: UnitKind = {
  ...{ mark: 'c', says: 'A connector of Score', memoryGb: 1, tasks: 256 },
}
/** What an app may have of a computer with so many bytes: a quarter, but never less than 4 GB, nor more than 8. */
export const appMemoryGb = (total: number): number =>
  Math.min(8, Math.max(4, Math.floor(total / 4 / 1024 ** 3)))
/** An app that agents work on (decision 250), with its database and its tools for building: these take the most. */
export const APP: UnitKind = {
  ...{ mark: 'a', says: 'An app that agents of Score work on', tasks: 1024 },
  memoryGb: appMemoryGb(totalmem()),
  shared: { ...TOGETHER, endsEarly: 900 },
  // Its first program outlives the one that the kernel ended, so that Score can read why (`work-apps/memory.ts`) and end the rest.
  more: ['OOMPolicy=continue'],
}
/** One command of a coding agent in its closed box (decision 266): tests and builds take as much as an app. */
export const AGENT_BOX: UnitKind = {
  ...{ mark: 'b', says: 'A command of a coding agent of Score', tasks: 1024 },
  memoryGb: appMemoryGb(totalmem()),
  shared: { ...TOGETHER, endsEarly: 900 },
}
const limitsOf = ({ memoryGb, tasks, more = [] }: UnitKind) => [
  ...[`MemoryMax=${memoryGb}G`, 'MemorySwapMax=0', `TasksMax=${tasks}`, 'CPUQuota=200%'],
  ...more,
]
/** What the kernel must say of them: systemd starts a unit without an error when it can't set one. */
const limitsSet = ({ memoryGb, tasks, shared }: UnitKind, together: number) =>
  `${memoryGb * 1024 ** 3}\n0\n${tasks}\n200000 100000\n` +
  (shared ? `${together * 1024 ** 3}\n0\n${shared.endsEarly}\n` : '')
const LOOK =
  'cd "/sys/fs/cgroup$(cut -d: -f3- /proc/self/cgroup)" && cat memory.max memory.swap.max pids.max cpu.max'
const LOOK_SHARED = `${LOOK} ../memory.max ../memory.swap.max /proc/self/oom_score_adj`
/** A scope can't be told how early it ends, so what starts in it says so itself; that takes no right. */
const CHOOM = '/usr/bin/choom'
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/

export interface DeskUnits extends LocalUnits {
  /** Of the row with this id. */
  nameOf(id: string): string
}

export function createDeskUnits(
  run: RunTool,
  installationId: string,
  runtimeDir: string | undefined,
  kind: UnitKind = DESK,
): DeskUnits {
  if (!isInstallationId(installationId)) throw new TypeError('Not an installation id')
  const prefix = `score-${installation8(installationId)}-${kind.mark}-`
  const ours = new RegExp(`^${prefix}[0-9a-f]{32}\\.scope$`)
  let ready = false

  const nameOf = (id: string): string => {
    if (!UUID.test(id)) throw new TypeError('Not the id of a started desk')
    return `${prefix}${id.replaceAll('-', '')}.scope`
  }
  const scope = (id: string): string[] => [
    ...['--user', '--scope', '--quiet', '--collect', '--no-ask-password'],
    '--expand-environment=no',
    `--unit=${nameOf(id)}`,
    `--description=${kind.says}`,
    ...(kind.shared ? [`--slice=${kind.shared.slice}`] : []),
    ...limitsOf(kind).map((limit) => `--property=${limit}`),
    '--',
  ]
  const early = kind.shared ? [CHOOM, '-n', String(kind.shared.endsEarly), '--'] : []

  return {
    nameOf,
    async test() {
      if (!runtimeDir) return
      const { shared } = kind
      const together = shared?.memoryGb() ?? 0
      // Kept by systemd until the computer or its session ends, also while nothing runs in the slice.
      if (shared)
        await run(SYSTEMCTL, [
          ...['--user', 'set-property', '--runtime', shared.slice],
          ...[`MemoryMax=${together}G`, 'MemorySwapMax=0'],
        ])
      const look = [...early, '/bin/sh', '-c', shared ? LOOK_SHARED : LOOK]
      const args = [...scope(crypto.randomUUID()), ...look]
      const { code, stdout } = await run(SYSTEMD_RUN, args)
      ready = code === 0 && stdout === limitsSet(kind, together)
    },
    ready: () => ready,
    wrap: (id, { file, args }) => ({
      file: SYSTEMD_RUN,
      // systemd-run needs the way to the user's systemd; what it starts gets nothing (invariant R2-11c).
      args: [...scope(id), ENV_BIN, '-i', ...early, file, ...args],
      env: { XDG_RUNTIME_DIR: runtimeDir ?? '' },
    }),
    async list() {
      const { code, stdout } = await run(SYSTEMCTL, [
        ...['--user', 'list-units', '--all', '--plain', '--no-legend', '--type=scope'],
        `${prefix}*`,
      ])
      if (code !== 0) return null
      return stdout
        .split('\n')
        .map((line) => line.trim().split(/\s+/)[0]!)
        .filter((name) => ours.test(name))
    },
    async kill(unit) {
      if (ours.test(unit)) await run(SYSTEMCTL, ['--user', 'kill', '--signal=SIGKILL', '--', unit])
    },
  }
}
