import { realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, isAbsolute } from 'node:path'
import { fileURLToPath } from 'node:url'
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
  /** More folders it can write in, each added by a person. */
  writableFolders?: readonly string[]
  /** What is kept from the program inside the workspace (decision 266), each folder before what is in it. */
  keptInside?: readonly KeptInside[]
  /** A real folder that is seen as /tmp, for commands that go on with what the one before left there. */
  tmp?: string
  /** Real folders inside the workspace that are covered by an empty read-only one. Nothing of this computer is shown there. */
  emptyInside?: readonly string[]
  /** Folders shown in the workspace with every change kept in memory: the folder itself is never written to. */
  layers?: readonly Layer[]
  /**
   * No way to the kernel's keyring (`no-keys.ts`): these files of /proc are covered, and bwrap reads the filter from the number behind
   * the last folder. Only with `handles`.
   */
  noKeys?: readonly string[]
  /** The most that /tmp, /home and /dev/shm hold, each. They are in memory. Left out: as much as the kernel gives. */
  roomBytes?: number
  /** The program is a desk's Chrome (RT.R6-3): it finds Score's rules for this kind of desk, and no others. */
  browserRules?: BrowserRules
  network: boolean
  /** The real file behind /etc/resolv.conf, only with the network on. */
  resolvConf: string | null
  /** HOME inside. It is an empty folder there unless something in it is bound. */
  home: string
  /** What `buildChildEnv` returned. */
  env: Readonly<Record<string, string>>
}

/**
 * `pin`: writable as before, but it can't be renamed or removed, for what it holds is kept. `read-only`: it can't be changed.
 * `hidden`: it is there, and can't be read.
 */
export interface KeptInside {
  path: string
  how: 'pin' | 'read-only' | 'hidden'
  folder: boolean
}

/**
 * It goes by names, not by open handles as the other folders do: bwrap would leave such a handle open in the box, and through it
 * the real folder could be written. So a name that is swapped for a link in the moment of the start leads to what the link names,
 * to be read there.
 */
export interface Layer {
  from: string
  /** Where it is seen, in the workspace. */
  at: string
}

export type BrowserRules = 'agent' | 'shared'

/** Score's own files, by name: there is no way to show another one. */
export const RULES_FILE: Readonly<Record<BrowserRules, string>> = {
  agent: fileURLToPath(new URL('../../desks/box/rules-agent.json', import.meta.url)),
  shared: fileURLToPath(new URL('../../desks/box/rules-shared.json', import.meta.url)),
}
/** Of this computer's /etc, an empty folder is put here: the rest of /etc can't be written to make the way. */
const RULES_TOP = '/etc/opt'
/** The only place where Chrome looks. */
const RULES_PLACE = `${RULES_TOP}/chrome/policies/managed/score.json`

export interface ConfinedCommand {
  file: string
  args: string[]
  /**
   * The environment to start bwrap itself with: always empty. The first process inside is bwrap, and the program can
   * read what it was started with in /proc/1/environ, whatever --clearenv says (measured with 0.11.1).
   */
  env: Record<string, never>
}

/** The numbers under which bwrap finds what is already open when it starts. */
export interface Handles {
  /** The first of `boundPaths`; the others follow. */
  folders: number
  /** Where bwrap says which process is the first inside, and with which code the program ended. */
  status?: number
}

/** Everything bound that somebody else than the system could swap for a link, in the order of `Handles.folders`. */
export const boundPaths = (c: Confinement): string[] => [
  ...(c.tmp === undefined ? [] : [c.tmp]),
  ...(c.network && c.resolvConf !== null ? [c.resolvConf] : []),
  c.workspace,
  ...(c.writableFolders ?? []),
  ...(c.keptInside ?? []).filter(({ how }) => how !== 'hidden').map(({ path }) => path),
  ...c.programFolders,
  ...(c.browserRules ? [RULES_FILE[c.browserRules]] : []),
]

export const DEFAULT_PATH = '/usr/bin:/bin'

/**
 * The whole command. Pure: ask `confinementProblem` first. With `handles` (`open-bound.ts`) the folders that were checked
 * are bound, whatever has their names by then.
 */
export function confinedCommand(bwrap: string, c: Confinement, handles?: Handles): ConfinedCommand {
  const variables = [
    ['PATH', c.env.PATH ?? DEFAULT_PATH],
    ['HOME', c.home],
    ...Object.entries(c.env).filter(([name]) => name !== 'PATH' && name !== 'HOME'),
  ] as const
  const setenv = variables.flatMap(([name, value]) => ['--setenv', name, value])
  const bind = (option: '--bind' | '--ro-bind', path: string) => [option, path, path]
  if (c.noKeys && !handles) throw new Error('The filter for the keyring needs an open file.')
  const inMemory = (path: string) => [
    ...(c.roomBytes === undefined ? [] : ['--size', String(c.roomBytes)]),
    ...['--tmpfs', path],
  ]
  let handle = handles?.folders
  const bindOpen = (option: '--bind' | '--ro-bind', path: string, place = path) =>
    handle === undefined ? [option, path, place] : [`${option}-fd`, String(handle++), place]
  return {
    file: bwrap,
    args: [
      '--unshare-all',
      ...(c.network ? ['--share-net'] : []),
      '--die-with-parent',
      '--new-session',
      ...(handles?.status === undefined ? [] : ['--json-status-fd', String(handles.status)]),
      '--clearenv',
      ...setenv,
      ...bind('--ro-bind', '/usr'),
      ...['--symlink', 'usr/bin', '/bin'],
      ...['--symlink', 'usr/lib', '/lib'],
      ...['--symlink', 'usr/lib64', '/lib64'],
      ...bind('--ro-bind', '/etc'),
      ...['--proc', '/proc'],
      ...(c.noKeys ?? []).flatMap((path) => ['--ro-bind', '/dev/null', path]),
      ...['--dev', '/dev'],
      ...inMemory('/dev/shm'),
      ...(c.tmp === undefined ? inMemory('/tmp') : bindOpen('--bind', c.tmp, '/tmp')),
      ...inMemory('/home'),
      ...(c.network && c.resolvConf !== null ? bindOpen('--ro-bind', c.resolvConf) : []),
      ...bindOpen(c.workspaceWritable ? '--bind' : '--ro-bind', c.workspace),
      ...(c.writableFolders ?? []).flatMap((path) => bindOpen('--bind', path)),
      ...(c.keptInside ?? []).flatMap(({ path, how, folder }) =>
        how !== 'hidden'
          ? bindOpen(how === 'pin' ? '--bind' : '--ro-bind', path)
          : folder
            ? ['--tmpfs', path, '--remount-ro', path]
            : ['--ro-bind', '/dev/null', path],
      ),
      ...(c.layers ?? []).flatMap(({ from, at }) => ['--overlay-src', from, '--tmp-overlay', at]),
      ...(c.emptyInside ?? []).flatMap((path) => ['--tmpfs', path, '--remount-ro', path]),
      // Last, so a program that lives in the workspace stays read-only.
      ...c.programFolders.flatMap((path) => bindOpen('--ro-bind', path)),
      ...(c.browserRules
        ? [
            ...['--tmpfs', RULES_TOP],
            ...bindOpen('--ro-bind', RULES_FILE[c.browserRules], RULES_PLACE),
            ...['--remount-ro', RULES_TOP],
          ]
        : []),
      // What holds the rest together is in memory too, and nobody's to write in: one could fill the memory there (LD-25).
      ...['--remount-ro', '/dev', '--remount-ro', '/'],
      ...(c.noKeys ? ['--seccomp', String(handle)] : []),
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
/** Read-only for everyone inside, and so is every folder in them: what is put there may run outside later. */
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
 * (`forbiddenForms`). It reads real paths now: only what `openBound` opened before is sure to be what this looked at.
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

  const writable = c.writableFolders ?? []
  const layers = c.layers ?? []
  for (const path of [
    c.workspace,
    ...(c.tmp === undefined ? [] : [c.tmp]),
    ...writable,
    ...c.programFolders,
    ...layers.map(({ from }) => from),
  ]) {
    const bad = badPath(path)
    if (bad) return bad
    if ([...LIVE, ...WHOLE, ...homes].some((wall) => isInside(path, wall)))
      return `${path} is too wide to be shown to a program.`
    if (LIVE.some((wall) => isInside(wall, path)))
      return `${path} holds this computer’s processes, devices or sockets.`
    if (walls.some((wall) => overlaps(path, wall)))
      return `${path} is, holds or lies in a folder that programs must not see.`
  }
  for (const path of c.emptyInside ?? []) {
    const bad = badPath(path)
    if (bad) return bad
    if (path === c.workspace || !isInside(c.workspace, path))
      return `${path} isn’t in the workspace.`
  }
  for (const [index, { path }] of (c.keptInside ?? []).entries()) {
    const bad = badPath(path)
    if (bad) return bad
    if (path === c.workspace || !isInside(c.workspace, path))
      return `${path} isn’t in the workspace.`
    // Bound later, the folder would cover what was kept in it before.
    if (c.keptInside!.slice(0, index).some((before) => isInside(path, before.path)))
      return `${path} would uncover what is kept in it.`
  }
  if (c.tmp !== undefined && [c.workspace, ...writable].some((other) => overlaps(c.tmp!, other)))
    return `${c.tmp} is, holds or lies in another folder that is shown.`
  for (const { from, at } of layers) {
    // It may not be there yet; what leads to it has to be.
    const bad = badPath(dirname(at)) ?? (realPath(at) === null ? null : badPath(at))
    if (bad) return bad
    if (!c.workspaceWritable || at === c.workspace || !isInside(c.workspace, at))
      return `${at} isn’t in the workspace.`
    if ([c.workspace, ...writable].some((other) => overlaps(from, other)))
      return `${from} could be changed by the program.`
  }
  for (const [index, path] of writable.entries()) {
    if (SYSTEM.some((wall) => overlaps(path, wall))) return `${path} belongs to the system.`
    // One of two that hold each other would quietly get the other's rights.
    const others = [c.workspace, ...writable.slice(0, index), ...c.programFolders]
    if (others.some((other) => overlaps(path, other)))
      return `${path} is, holds or lies in another folder that is shown.`
  }
  if (c.workspaceWritable) {
    if (SYSTEM.some((wall) => overlaps(c.workspace, wall)))
      return `${c.workspace} belongs to the system.`
    // A later bind covers an earlier one, so this would quietly make the workspace read-only.
    if (c.programFolders.some((program) => isInside(program, c.workspace)))
      return 'The program’s folder holds the folder it must be able to write in.'
  }

  if (c.browserRules) {
    for (const path of [RULES_FILE[c.browserRules], RULES_TOP]) {
      const bad = badPath(path)
      if (bad) return bad
    }
    if (c.workspaceWritable && isInside(c.workspace, RULES_FILE[c.browserRules]))
      return 'The browser could change its own rules.'
  }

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
