import { randomUUID } from 'node:crypto'
import { dirname, join } from 'node:path'
import { isInside } from '../../workspace/policy.ts'
import {
  confinedCommand,
  confinementProblem,
  DEFAULT_PATH,
  type Confinement,
} from '../../runtimes/confine/args.ts'
import type { FoundBwrap } from '../../runtimes/confine/find-bwrap.ts'
import { keyFiles, noKeysFilter } from '../../runtimes/confine/no-keys.ts'
import { closeBound, openBound } from '../../runtimes/confine/open-bound.ts'
import type { LocalProcess, Processes } from '../../runtimes/score/sandbox/local-ending.ts'
import { readStatus } from '../../runtimes/score/sandbox/local-run.ts'
import {
  HELD,
  heldHelper,
  type HeldChild,
  type StartHeld,
} from '../../runtimes/score/sandbox/start-process.ts'
import type { DeskPlace } from '../desk-folder.ts'
import type { DeskStore } from '../desk-store.ts'
import { DeskError, SHARED_DESK, type DeskId, type ScreenKind } from '../types.ts'
import type { DeskUnits } from './desk-units.ts'
import { DESK_PROGRAM, desktopConfinement, NO_DRIVER, type DesktopPrograms } from './desktop.ts'
import { browserArgs, CHROME, desktopChromeArgs, PROXY_PORT, screenArgs } from './switches.ts'

// One box: bwrap without a network, in a unit with limits, and in it `desk.mjs` with one plan. It is held back until its
// row is stored. What can't be confined or limited isn't started at all.

export { DESK_PROGRAM }
const HOME = '/home/desk'
const DISPLAY = ':1'
const DISPLAYS = '/tmp/.X11-unix'

/** Full real paths, but the screen's: /usr is shown, and a system may choose its Xvnc by a link in there. */
export interface DeskPrograms {
  node: string
  screen: string
  browser: string
}
export const DESK_PROGRAMS: Omit<DeskPrograms, 'node'> = {
  screen: '/usr/bin/Xvnc',
  browser: CHROME,
}

/** Shows a page of an app in Chrome on a Linux desktop, whose own programs reach nothing else either. */
export const chromeOnDesktop = (address: string): { program: string; args: string[] } => ({
  program: DESK_PROGRAMS.browser,
  args: desktopChromeArgs(join(HOME, 'chrome'), address),
})

export interface BoxDeps {
  start: StartHeld
  bwrap(): FoundBwrap
  /** `pdeathsigSupport().python`: runs the helper that waits for the row. */
  python(): string | null
  /** Every folder no program may see, in all its forms. */
  forbidden: readonly string[]
  programs: DeskPrograms
  /** Left out, or without a driver: no desktop starts. */
  desktop?: DesktopPrograms
  store: Pick<DeskStore, 'made'>
  processes: Processes
  units: Pick<DeskUnits, 'ready' | 'wrap' | 'nameOf'>
  /** What the screen or the browser said before a start failed. Never anything of a page. */
  log(text: string): void
}

export interface Box {
  target: LocalProcess
  /** Its browser, or what operates its desktop, answers and its sockets are made. Never settles when it ends before that. */
  ready: Promise<void>
  /** Why it isn't there any more, as a sentence. Never rejects. */
  ended: Promise<string>
  /** Lets go of its pipes. */
  release(): void
}

/** What of this computer a desk sees beside its folder. The probe shows the same. */
export const shownToDesks = (
  { node, browser }: DeskPrograms,
  desk: DeskId,
): Required<Pick<Confinement, 'programFolders' | 'browserRules'>> => ({
  programFolders: [...new Set([node, DESK_PROGRAM, browser].map((path) => dirname(path)))].filter(
    (folder) => !isInside('/usr', folder),
  ),
  browserRules: desk === SHARED_DESK ? 'shared' : 'agent',
})

export function deskConfinement(
  desk: DeskId,
  { box, profile, inside }: DeskPlace,
  programs: DeskPrograms,
): Confinement {
  const plan = {
    home: HOME,
    display: DISPLAY,
    displays: DISPLAYS,
    screen: {
      file: programs.screen,
      args: screenArgs(DISPLAY, inside.rfb),
      makes: [inside.rfb, join(DISPLAYS, `X${DISPLAY.slice(1)}`)],
    },
    browser: { file: programs.browser, args: browserArgs(profile) },
    // The first message on the control line. Its answer shows that the browser is there.
    hello: `${JSON.stringify({ id: 0, method: 'Browser.getVersion' })}\0`,
    proxy: { port: PROXY_PORT, socket: inside.proxy },
    control: inside.control,
    end: inside.end,
  }
  return {
    program: programs.node,
    args: [DESK_PROGRAM, JSON.stringify(plan)],
    ...shownToDesks(programs, desk),
    workspace: box,
    workspaceWritable: true,
    network: false,
    resolvConf: null,
    home: HOME,
    env: { PATH: DEFAULT_PATH, LANG: 'C.UTF-8' },
  }
}

const NOT_BEGUN = 'The box for the screen couldn’t be started.'
/** By the codes of `desk.mjs`. 1 is bwrap's own word for "I couldn't begin it". */
const ENDS: Record<number, string> = {
  0: 'The browser was closed.',
  1: NOT_BEGUN,
  10: 'The screen was started without a plan.',
  11: 'The screen ended by itself.',
  12: 'The browser ended by itself.',
  13: 'The connection to the screen broke.',
  14: 'The desktop’s message bus ended by itself.',
  15: 'The desktop’s window manager ended by itself.',
}
const DESKTOP_ENDS: Record<number, string> = {
  ...ENDS,
  0: 'The desktop was closed.',
  12: 'The program that operates the desktop ended by itself.',
}
const KILLED: Record<ScreenKind, string> = {
  browser:
    'The screen and its browser were ended from outside, perhaps because they needed too much memory.',
  desktop:
    'The desktop and its programs were ended from outside, perhaps because they needed too much memory.',
}

function confinementOf(desk: DeskId, place: DeskPlace, deps: BoxDeps, kind: ScreenKind) {
  if (kind === 'browser') return deskConfinement(desk, place, deps.programs)
  const { desktop } = deps
  if (!desktop?.driver) throw new DeskError(NO_DRIVER)
  return desktopConfinement(place, { ...desktop, driver: desktop.driver })
}
const LOG_MAX = 2000

/** Throws `DeskError` when nothing was started; then there is no row either. Nothing is awaited before the start. */
export function startBox(
  desk: DeskId,
  place: DeskPlace,
  deps: BoxDeps,
  kind: ScreenKind = 'browser',
): Box {
  // Neither a page nor a program on a desktop may use the keys of the person's session (LD-20).
  const confinement = { ...confinementOf(desk, place, deps, kind), noKeys: keyFiles() }
  const bwrap = deps.bwrap()
  const python = deps.python()
  if (!bwrap.ok) throw new DeskError(bwrap.reason)
  if (python === null) throw new DeskError(NOT_BEGUN)
  if (!deps.units.ready())
    throw new DeskError('This computer can’t limit how much memory a screen takes.')
  const id = randomUUID()
  const child = hold(id, bwrap.path, python, confinement, deps)
  if (child.identity === null) {
    child.kill()
    throw new DeskError(NOT_BEGUN)
  }
  const target: LocalProcess = { id, runId: desk, processes: [child.identity] }
  try {
    deps.store.made({ id, desk, process: child.identity, unit: deps.units.nameOf(id) })
  } catch {
    // The helper still waits; without its byte it runs nothing.
    child.kill()
    throw new DeskError('The start of the screen couldn’t be stored, so nothing was started.')
  }
  return follow(child, target, deps, kind)
}

function hold(
  id: string,
  bwrap: string,
  python: string,
  confinement: Confinement,
  deps: BoxDeps,
): HeldChild {
  const filter = noKeysFilter()
  if (!filter)
    throw new DeskError('Score can’t close the box for screens on this kind of processor.')
  let open: number[]
  try {
    open = openBound(confinement)
  } catch {
    throw new DeskError(confinementProblem(confinement, deps.forbidden) ?? NOT_BEGUN)
  }
  try {
    const problem = confinementProblem(confinement, deps.forbidden)
    if (problem !== null) throw new DeskError(problem)
    const { file, args, env } = deps.units.wrap(id, confinedCommand(bwrap, confinement, HELD))
    return deps.start(python, [...heldHelper(open, filter), file, ...args], { env, open, filter })
  } finally {
    closeBound(open)
  }
}

/** Lets it run. */
function follow(child: HeldChild, target: LocalProcess, deps: BoxDeps, kind: ScreenKind): Box {
  let begun = false
  const said = { out: '', err: '' }
  const { promise: ready, resolve } = Promise.withResolvers<void>()
  child.onOutput((stream, piece) => {
    if (begun) return
    said[stream] = (said[stream] + piece.toString('latin1')).slice(-LOG_MAX)
    if (!said.out.includes('ready\n')) return
    begun = true
    resolve()
  })
  let inside: number | null = null
  child.onStatus((text) => {
    const known = inside
    inside = readStatus(text).inside
    if (known !== null || inside === null) return
    // It may have ended before this is read, and its number may be a stranger's by now.
    const startTime = deps.processes.startOf(inside, target.processes[0]!.pid)
    if (startTime !== null) target.processes.push({ pid: inside, startTime })
  })
  child.go()
  return {
    target,
    ready,
    ended: child.ended.then((code) => {
      if (!begun && said.err) deps.log(said.err)
      if (inside === null) return NOT_BEGUN
      const ends = kind === 'desktop' ? DESKTOP_ENDS : ENDS
      return (code === null ? undefined : ends[code]) ?? KILLED[kind]
    }),
    release: () => child.kill(),
  }
}
