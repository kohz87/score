import { installation8, isInstallationId } from '../../installation-identity.ts'
import {
  ENV_BIN,
  SYSTEMCTL,
  SYSTEMD_RUN,
  type RunTool,
} from '../../runtimes/coding/unit-systemd-types.ts'
import type { LocalUnits } from '../../runtimes/score/sandbox/local-unit.ts'

// How much of this computer one desk may take: a scope of the user's systemd, as for a local command (`local-unit.ts`),
// with a name and limits of its own. The clean-up of local commands kills all units with *their* name.

const LIMITS = ['MemoryMax=3G', 'MemorySwapMax=0', 'TasksMax=1024', 'CPUQuota=200%']
/** What the kernel must say of them: systemd starts a unit without an error when it can't set one. */
const LIMITS_SET = `${3 * 1024 ** 3}\n0\n1024\n200000 100000\n`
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
): DeskUnits {
  if (!isInstallationId(installationId)) throw new TypeError('Not an installation id')
  const prefix = `score-${installation8(installationId)}-d-`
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
    '--description=The screen of a Score agent',
    ...LIMITS.map((limit) => `--property=${limit}`),
    '--',
  ]

  return {
    nameOf,
    async test() {
      if (!runtimeDir) return
      const args = [...scope(crypto.randomUUID()), '/bin/sh', '-c', LOOK]
      const { code, stdout } = await run(SYSTEMD_RUN, args)
      ready = code === 0 && stdout === LIMITS_SET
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
