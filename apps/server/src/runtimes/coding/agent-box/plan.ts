import { existsSync, lstatSync, readdirSync, realpathSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { z } from 'zod'
import { isInside } from '../../../workspace/policy.ts'
import { DEFAULT_PATH, type Confinement, type KeptInside } from '../../confine/args.ts'
import { keyFiles } from '../../confine/no-keys.ts'

// What Score writes down for the box of one turn, and the confinement of one command (decision 266).

export const PlanSchema = z.strictObject({
  /** The real folder the turn works in. */
  folder: z.string(),
  /** HOME in the box, kept for this agent and this folder: caches of npm and the like. */
  home: z.string(),
  /** Seen as /tmp, for as long as the turn lasts. */
  tmp: z.string(),
  /** Score's own: words of the passes, and who holds which folder. */
  passes: z.string(),
  holds: z.string(),
  bwrap: z.string(),
  python: z.string(),
  /** Programs of the person that commands may start, read-only. */
  programs: z.array(z.string()),
  path: z.string(),
  /** SCORE_BOX in the box, new for each turn: a command that stays in it looks for exactly this first (`passes.ts`). */
  mark: z.string(),
  /** What a command finds in its environment, beside PATH and HOME. */
  env: z.record(z.string(), z.string()),
  forbidden: z.array(z.string()),
  /** For a unit with limits; null: this computer has none, and only processes and files are limited. */
  unit: z.strictObject({ installationId: z.string(), runtimeDir: z.string() }).nullable(),
  /** The folder with the socket of the door for packages, which is there once the person has said yes. */
  way: z.string(),
  node: z.string(),
})
export type BoxPlan = z.infer<typeof PlanSchema>

const WAY = fileURLToPath(new URL('./packages-way.mjs', import.meta.url))
const WAY_PORT = 3128
const PRLIMIT = '/usr/bin/prlimit'
const PROCESSES = 1024
export const FILE_MAX_BYTES = 8 * 1024 ** 3
/** Sets what `--setenv` of a confinement doesn't take, then becomes the shell that was asked for. */
const SET = 'n=$1; shift; while [ "$n" -gt 0 ]; do export "$1"; shift; n=$((n-1)); done; exec "$@"'

/** Where Chrome's own package puts it. `/usr/bin/google-chrome` only leads there. */
const CHROME = '/opt/google/chrome'

/** A folder that stands where it says, and not a link to another one, which could be a whole home. */
function isItself(path: string): boolean {
  try {
    return lstatSync(path).isDirectory() && realpathSync(path) === path
  } catch {
    return false
  }
}
/** The browsers that can be shown to commands in `folder`. */
function browsersFor(home: string, folder: string, chrome: string) {
  const downloaded = join(existsSync(home) ? realpathSync(home) : home, '.cache', 'ms-playwright')
  const isShown = (path: string) => isItself(path) && !isInside(path, folder)
  const holdsOne = (path: string) => {
    try {
      return readdirSync(path).some((name) => /^(chromium|firefox|webkit)/.test(name))
    } catch {
      return false
    }
  }
  return {
    chrome: isShown(chrome) && existsSync(join(chrome, 'google-chrome')) ? chrome : null,
    downloaded: isShown(downloaded) && holdsOne(downloaded) ? downloaded : null,
  }
}

/** Node's folder and its npm. */
const besideNode = (node: string): string[] => {
  const modules = join(dirname(node), '..', 'lib', 'node_modules')
  return [dirname(node), ...(existsSync(modules) ? [realpathSync(modules)] : [])]
}

/**
 * Toolchains in a person's home, by the folders their installers make. Only the programs: a folder beside them often holds a sign-in,
 * like `~/.cargo/credentials.toml`. `path`: what comes into PATH.
 */
export function toolchains(
  home: string,
  node: string,
  folder: string,
  chrome = CHROME,
): {
  programs: string[]
  path: string[]
  browsers: { chrome: string | null; downloaded: string | null }
} {
  const found: { show: string; path?: string }[] = []
  const inHome = (...names: string[]) => join(home, ...names)
  const versions = (dir: string, bin: string) => {
    if (existsSync(dir))
      for (const name of readdirSync(dir))
        if (existsSync(join(dir, name, bin))) found.push({ show: join(dir, name) })
  }
  versions(inHome('.nvm', 'versions', 'node'), 'bin')
  versions(inHome('.pyenv', 'versions'), 'bin')
  versions(inHome('.local', 'share', 'uv', 'python'), 'bin')
  for (const [show, path = show] of [
    [inHome('.cargo', 'bin')],
    [inHome('.rustup'), ''],
    [inHome('.bun', 'bin')],
    [inHome('.deno', 'bin')],
    [inHome('go', 'bin')],
    [inHome('.local', 'go'), inHome('.local', 'go', 'bin')],
    [inHome('.cache', 'node', 'corepack'), ''],
    [inHome('.local', 'bin', 'uv'), ''],
    [inHome('.local', 'bin', 'uvx'), ''],
  ] as [string, string?][])
    if (existsSync(show)) found.push({ show, path })
  const real = (path: string) => realpathSync(path)
  // Without a browser every browser test of a project would have to leave the box, and each one asks a person (AB-18).
  const browsers = browsersFor(home, folder, chrome)
  for (const show of [browsers.chrome, browsers.downloaded]) if (show) found.push({ show })
  const programs = [...besideNode(node), ...found.map(({ show }) => real(show))]
  return {
    browsers,
    programs: [...new Set(programs)].filter((path) => !isInside('/usr', path)),
    path: [
      dirname(node),
      ...found.flatMap(({ path }) => (path && existsSync(path) ? [real(path)] : [])),
    ],
  }
}

/** One command. `args`: what Claude Code gave its shell; `cwd`: where. */
export function confinementOf(
  plan: BoxPlan,
  keptInside: readonly KeptInside[],
  { args, cwd }: { args: readonly string[]; cwd: string },
): Confinement {
  const socket = join(plan.way, 's')
  const isOpen = existsSync(socket)
  const proxy = `http://127.0.0.1:${WAY_PORT}`
  const values = {
    ...plan.env,
    ...{ PATH: [join(plan.folder, 'node_modules', '.bin'), plan.path].join(':') },
    ...{ HOME: plan.home, TMPDIR: '/tmp', SHELL: '/usr/bin/bash', PWD: cwd, SCORE_BOX: plan.mark },
    ...(isOpen && { HTTPS_PROXY: proxy, https_proxy: proxy, NODE_USE_ENV_PROXY: '1' }),
  }
  const set = Object.entries(values).map(([name, value]) => `${name}=${value}`)
  const limits = [`--fsize=${FILE_MAX_BYTES}`, ...(plan.unit ? [] : [`--nproc=${PROCESSES}`])]
  return {
    program: PRLIMIT,
    args: [
      ...[
        ...limits,
        '--',
        '/usr/bin/bash',
        '-c',
        `cd "$1" || exit 125; shift; ${SET}`,
        'score',
        cwd,
      ],
      ...[String(set.length), ...set],
      ...(isOpen ? [plan.node, WAY, socket, String(WAY_PORT)] : []),
      ...['/usr/bin/bash', ...args],
    ],
    programFolders: [...plan.programs, plan.way, ...(isOpen ? [WAY] : [])],
    writableFolders: [plan.home],
    workspace: plan.folder,
    workspaceWritable: true,
    keptInside,
    noKeys: keyFiles(),
    tmp: plan.tmp,
    network: false,
    resolvConf: null,
    home: '/home/agent',
    env: { PATH: DEFAULT_PATH, LANG: 'C.UTF-8' },
  }
}
