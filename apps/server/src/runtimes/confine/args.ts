import { realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, isAbsolute } from 'node:path'
import { isInside } from '../../workspace/policy.ts'
import { buildChildEnv } from '../coding/env.ts'

// Confinement is an allow list (RT-runtime 5.3): what isn't bound here doesn't exist for the program. The options are
// fixed. There is no way to pass one more, and nothing outside this folder writes a bwrap line.

export interface Confinement {
  /** Absolute, and its own real path. */
  program: string
  args: readonly string[]
  /** Bound read-only (Node isn't under /usr here). */
  programFolders: readonly string[]
  workspace: string
  workspaceWritable: boolean
  /** Codex: its login folder. */
  writableFolders: readonly string[]
  network: boolean
  /** The real file behind /etc/resolv.conf, only with the network on. */
  resolvConf: string | null
  /** HOME inside. It is an empty folder there unless something in it is bound. */
  home: string
  /** What `buildChildEnv` returned. */
  env: Readonly<Record<string, string>>
}

export interface ConfinedCommand {
  file: string
  args: string[]
  /**
   * The environment to start bwrap itself with: always empty. The first process inside is bwrap, and the program can
   * read what it was started with in /proc/1/environ, whatever --clearenv says (measured with 0.11.1).
   */
  env: Record<string, never>
}

export const DEFAULT_PATH = '/usr/bin:/bin'

/** The whole command. Pure: ask `confinementProblem` first. */
export function confinedCommand(bwrap: string, c: Confinement): ConfinedCommand {
  const variables = [
    ['PATH', c.env.PATH ?? DEFAULT_PATH],
    ['HOME', c.home],
    ...Object.entries(c.env).filter(([name]) => name !== 'PATH' && name !== 'HOME'),
  ] as const
  const setenv = variables.flatMap(([name, value]) => ['--setenv', name, value])
  const bind = (option: '--bind' | '--ro-bind', path: string) => [option, path, path]
  return {
    file: bwrap,
    args: [
      '--unshare-all',
      ...(c.network ? ['--share-net'] : []),
      '--die-with-parent',
      '--new-session',
      '--clearenv',
      ...setenv,
      ...bind('--ro-bind', '/usr'),
      ...['--symlink', 'usr/bin', '/bin'],
      ...['--symlink', 'usr/lib', '/lib'],
      ...['--symlink', 'usr/lib64', '/lib64'],
      ...bind('--ro-bind', '/etc'),
      ...['--proc', '/proc'],
      ...['--dev', '/dev'],
      ...['--tmpfs', '/tmp'],
      ...['--tmpfs', '/home'],
      ...(c.network && c.resolvConf !== null ? bind('--ro-bind', c.resolvConf) : []),
      ...bind(c.workspaceWritable ? '--bind' : '--ro-bind', c.workspace),
      ...c.writableFolders.flatMap((path) => bind('--bind', path)),
      // Last, so a program that lives in a writable folder (Codex, in its login folder) stays read-only.
      ...c.programFolders.flatMap((path) => bind('--ro-bind', path)),
      ...['--chdir', c.workspace],
      '--',
      c.program,
      ...c.args,
    ],
    env: {},
  }
}

/** Never bound, and nothing in them either: processes, devices, sockets. */
const LIVE = ['/proc', '/sys', '/dev', '/run']
/** Never bound as a whole. */
const WHOLE = ['/home', '/tmp']
/** Read-only for everyone inside. */
const SYSTEM = ['/usr', '/etc']

const overlaps = (a: string, b: string) => isInside(a, b) || isInside(b, a)

type RealPath = (path: string) => string | null
const realPathOf: RealPath = (path) => {
  try {
    return realpathSync(path)
  } catch {
    return null
  }
}

/**
 * Why this must not be started, or null. `forbidden` is the list of `workspace/root-policy.ts` in all its forms
 * (`forbiddenForms`), without the one login folder the program itself needs. It reads real paths now: a folder swapped for
 * a link between this and the start is not seen.
 */
export function confinementProblem(
  c: Confinement,
  forbidden: readonly string[],
  realPath: RealPath = realPathOf,
): string | null {
  const badPath = (path: string): string | null => {
    if (/[\0\r\n]/.test(path)) return 'A path holds a character that isn’t allowed.'
    if (!isAbsolute(path)) return `${path} isn’t a full path.`
    if (realPath(path) !== path) return `${path} doesn’t exist, or is reached through a link.`
    return null
  }
  const homes = [homedir(), realPath(homedir()), c.home].filter((path) => path !== null)
  const walls = forbidden.flatMap((path) => [path, realPath(path) ?? path])

  const writable = [...(c.workspaceWritable ? [c.workspace] : []), ...c.writableFolders]
  for (const path of [c.workspace, ...c.writableFolders, ...c.programFolders]) {
    const bad = badPath(path)
    if (bad) return bad
    if ([...LIVE, ...WHOLE, ...homes].some((wall) => isInside(path, wall)))
      return `${path} is too wide to be shown to a program.`
    if (LIVE.some((wall) => isInside(wall, path)))
      return `${path} holds this computer’s processes, devices or sockets.`
    if (walls.some((wall) => overlaps(path, wall)))
      return `${path} is, holds or lies in a folder that programs must not see.`
  }
  for (const path of writable)
    if (SYSTEM.some((wall) => isInside(path, wall))) return `${path} belongs to the system.`

  // A later bind covers an earlier one, so two that overlap would quietly change what may be written.
  if (c.writableFolders.some((path) => overlaps(path, c.workspace)))
    return 'The workspace and a folder the program may write in overlap.'
  if (c.programFolders.some((program) => writable.some((path) => isInside(program, path))))
    return 'The program’s folder holds a folder it must be able to write in.'

  const badProgram = badPath(c.program)
  if (badProgram) return badProgram
  if (!['/usr', ...c.programFolders].some((folder) => isInside(folder, dirname(c.program))))
    return `${c.program} isn’t in a folder that is shown to it.`
  if (c.args.some((arg) => arg.includes('\0'))) return 'An argument holds a NUL character.'

  if (!isAbsolute(c.home) || /[\0\r\n]/.test(c.home)) return 'The home folder isn’t a full path.'
  if (c.resolvConf !== null && !c.network)
    return 'The name servers are only shown with the network on.'
  if (c.resolvConf !== null && realPath('/etc/resolv.conf') !== c.resolvConf)
    return `${c.resolvConf} isn’t this computer’s list of name servers.`

  const kept = buildChildEnv({ ...c.env })
  const dropped = Object.keys(c.env).find((name) => !(name in kept))
  if (dropped !== undefined) return `The variable ${dropped} may not be passed on.`
  return null
}

/** The real file behind /etc/resolv.conf, for `resolvConf`. */
export const realResolvConf = (): string | null => realPathOf('/etc/resolv.conf')
