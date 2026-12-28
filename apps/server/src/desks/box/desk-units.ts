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
// with a name and limits of its own. The clean-up of local commands kills all units with *their* name.

export interface UnitKind {
  /** In its name. */
  mark: 'd' | 'c' | 'a'
  says: string
  memoryGb: number
  tasks: number
}
const DESK: UnitKind = { mark: 'd', says: 'The screen of a Score agent', memoryGb: 3, tasks: 1024 }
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
}
const limitsOf = ({ memoryGb, tasks }: UnitKind) => [
  ...[`MemoryMax=${memoryGb}G`, 'MemorySwapMax=0', `TasksMax=${tasks}`, 'CPUQuota=200%'],
]
/** What the kernel must say of them: systemd starts a unit without an error when it can't set one. */
const limitsSet = ({ memoryGb, tasks }: UnitKind) =>
  `${memoryGb * 1024 ** 3}\n0\n${tasks}\n200000 100000\n`
const LOOK =
  'cd "/sys/fs/cgroup$(cut -d: -f3- /proc/self/cgroup)" && cat memory.max memory.swap.max pids.max cpu.max'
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
    ...limitsOf(kind).map((limit) => `--property=${limit}`),
    '--',
  ]

  return {
    nameOf,
    async test() {
      if (!runtimeDir) return
      const args = [...scope(crypto.randomUUID()), '/bin/sh', '-c', LOOK]
      const { code, stdout } = await run(SYSTEMD_RUN, args)
      ready = code === 0 && stdout === limitsSet(kind)
    },
    ready: () => ready,
    wrap: (id, { file, args }) => ({
      file: SYSTEMD_RUN,
      // systemd-run needs the way to the user's systemd; what it starts gets nothing (invariant R2-11c).
      args: [...scope(id), ENV_BIN, '-i', file, ...args],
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
