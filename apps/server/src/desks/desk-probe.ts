import { accessSync, constants, statSync } from 'node:fs'
import { confinedCommand, confinementProblem, type Confinement } from '../runtimes/confine/args.ts'
import type { FoundBwrap } from '../runtimes/confine/find-bwrap.ts'
import { probeConfinement, type ProbeDeps } from '../runtimes/confine/probe.ts'
import { NO_DRIVER, shownToDesktops, type DesktopPrograms } from './box/desktop.ts'
import { shownToDesks, type DeskPrograms } from './box/start.ts'
import { SHARED_DESK } from './types.ts'

// May a desk start here? The programs are there, a unit holds its limits, and the box hides what it must with everything
// shown in it that a desk sees. For GET /api/settings/sandbox.

export type DeskReady = { ready: true; reason: null } | { ready: false; reason: string }

export const DESK_UNTESTED: DeskReady = {
  ready: false,
  reason: 'The box for screens hasn’t been tested yet.',
}

export interface DeskProbeDeps extends Pick<ProbeDeps, 'home' | 'forbidden' | 'runtimeDir'> {
  programs: DeskPrograms
  bwrap(): FoundBwrap
  python(): string | null
  /** `DeskUnits.ready`, after its test. */
  limited(): boolean
  isProgram?(path: string): boolean
  probe?: typeof probeConfinement
}

const canRun = (path: string): boolean => {
  try {
    accessSync(path, constants.X_OK)
    return statSync(path).isFile()
  } catch {
    return false
  }
}

const no = (reason: string): DeskReady => ({ ready: false, reason })
const NO_BROWSER = 'Google Chrome isn’t installed.'
const NO_SCREEN = 'TigerVNC’s Xvnc isn’t installed.'

/** Never throws. */
export const probeDesk = (deps: DeskProbeDeps): Promise<DeskReady> =>
  probeBox(
    deps,
    [
      [deps.programs.browser, NO_BROWSER],
      [deps.programs.screen, NO_SCREEN],
    ],
    ['agent', SHARED_DESK].map((desk) => shownToDesks(deps.programs, desk)),
  )

/** The same for a Linux desktop. Never throws, and starts none of the desktop's programs. */
export const probeDesktop = async (
  deps: Omit<DeskProbeDeps, 'programs'> & {
    programs: DesktopPrograms
    /** Why the driver that each start gets a copy of isn't there, or null: it is. Left out: that of `programs` counts. */
    noDriver?: string | null
  },
): Promise<DeskReady> => {
  const { driver, screen, bus, windows } = deps.programs
  const { noDriver = driver === null ? NO_DRIVER : null } = deps
  if (noDriver !== null) return no(noDriver)
  const isNone = `The Linux desktop isn’t set up: ${driver} isn’t a program that Score may start.`
  const needs: Needs = [
    ...(driver === null ? [] : ([[driver, isNone]] as const)),
    [screen, NO_SCREEN],
    [windows, 'The window manager xfwm4 isn’t installed.'],
    [bus, 'dbus-daemon isn’t installed.'],
  ]
  return probeBox(deps, needs, [shownToDesktops(deps.programs)])
}

type Needs = readonly (readonly [program: string, reason: string])[]

async function probeBox(
  deps: Omit<DeskProbeDeps, 'programs'> & { programs: { node: string } },
  needs: Needs,
  kinds: readonly Partial<Confinement>[],
): Promise<DeskReady> {
  const { programs, forbidden, isProgram = canRun, probe = probeConfinement } = deps
  const bwrap = deps.bwrap()
  if (!bwrap.ok) return no(bwrap.reason)
  for (const [program, reason] of needs) if (!isProgram(program)) return no(reason)
  if (!isProgram(programs.node) || deps.python() === null)
    return no('Score can’t start programs in a way that it can surely end.')
  if (!deps.limited()) return no('This computer can’t limit how much memory a screen takes.')
  for (const shown of kinds) {
    let problem: string | null = null
    const result = await probe({
      ...{ home: deps.home, runtimeDir: deps.runtimeDir, forbidden, network: false },
      find: () => bwrap,
      command(file, confinement) {
        const asDesk = { ...confinement, ...shown }
        problem ??= confinementProblem(asDesk, forbidden)
        // By name: only the test's own folders were opened. A real start opens all of them first.
        return confinedCommand(file, asDesk)
      },
    })
    if (problem !== null) return no(problem)
    if (!result.passed) return no(result.reason)
  }
  return { ready: true, reason: null }
}
