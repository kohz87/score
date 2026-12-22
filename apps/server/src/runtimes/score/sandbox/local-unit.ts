import { installation8, isInstallationId } from '../../../installation-identity.ts'
import { ENV_BIN, SYSTEMCTL, SYSTEMD_RUN, type RunTool } from '../../coding/unit-systemd-types.ts'
import type { ConfinementState } from '../../confine/state.ts'

// How much of this computer one local command may take. bwrap sets no limit, so the command runs in a unit of the user's
// systemd: a scope, which leaves the process Score's own child. Without one, only processes and file sizes are limited.

const PROCESSES = 512
const FILE_BYTES = 2 * 1024 ** 3
const LIMITS = ['MemoryMax=2G', 'MemorySwapMax=0', `TasksMax=${PROCESSES}`, 'CPUQuota=200%']
/** What the kernel must say of these limits. systemd starts a unit without an error when it can't set one. */
const LIMITS_SET = `${2 * 1024 ** 3}\n0\n${PROCESSES}\n200000 100000\n`
const LOOK =
  'cd "/sys/fs/cgroup$(cut -d: -f3- /proc/self/cgroup)" && cat memory.max memory.swap.max pids.max cpu.max'

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/

export interface Command {
  file: string
  args: readonly string[]
  env: Record<string, string>
}

export interface LocalUnits {
  /** Tries one. Once at the start of the server, before `ready` is asked. */
  test(): Promise<void>
  /** Whether a unit holds the limits here. */
  ready(): boolean
  /** The same command in a unit of its own. It keeps its process number and everything that is open. */
  wrap(sandboxId: string, command: Command): Command
  /** The units of this installation that are there. Null: systemd didn't say. */
  list(): Promise<string[] | null>
  /** Kills everything in it. */
  kill(unit: string): Promise<void>
}

export function createLocalUnits(
  run: RunTool,
  installationId: string,
  runtimeDir: string | undefined,
): LocalUnits {
  if (!isInstallationId(installationId)) throw new TypeError('Not an installation id')
  const prefix = `score-${installation8(installationId)}-l-`
  const ours = new RegExp(`^${prefix}[0-9a-f]{32}\\.scope$`)
  let ready = false

  const scope = (sandboxId: string): string[] => {
    if (!UUID.test(sandboxId)) throw new TypeError('Not a sandbox id')
    return [
      '--user',
      '--scope',
      '--quiet',
      '--collect',
      '--no-ask-password',
      '--expand-environment=no',
      `--unit=${prefix}${sandboxId.replaceAll('-', '')}.scope`,
      // Without one, systemd would write the whole command into the computer's log.
      '--description=A command of a Score agent',
      ...LIMITS.map((limit) => `--property=${limit}`),
      '--',
    ]
  }

  return {
    async test() {
      if (!runtimeDir) return
      const args = [...scope(crypto.randomUUID()), '/bin/sh', '-c', LOOK]
      const { code, stdout } = await run(SYSTEMD_RUN, args)
      ready = code === 0 && stdout === LIMITS_SET
    },
    ready: () => ready,
    wrap: (sandboxId, { file, args }) => ({
      file: SYSTEMD_RUN,
      // systemd-run needs the way to the user's systemd; what it starts gets nothing (invariant R2-11c).
      args: [...scope(sandboxId), ENV_BIN, '-i', file, ...args],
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

/** For a computer without units. Set inside: outside, every process of the person would count against the limit. */
export const withLimits = (
  program: string,
  args: readonly string[],
): { program: string; args: string[] } => ({
  program: '/usr/bin/prlimit',
  args: [`--nproc=${PROCESSES}`, `--fsize=${FILE_BYTES}`, '--', program, ...args],
})

export type LocalOffer = { ready: true; note: string | null } | { ready: false; reason: string }

/** Whether `local` may be chosen, and what to say of it. */
export function localOffer(
  state: Readonly<ConfinementState>,
  network: boolean,
  limited: boolean,
): LocalOffer {
  if (!(network ? state.networkOn : state.networkOff).passed)
    return {
      ready: false,
      reason: 'This computer can’t confine commands, so they can only run in Docker.',
    }
  return { ready: true, note: limited ? null : 'Commands run without a memory limit.' }
}
