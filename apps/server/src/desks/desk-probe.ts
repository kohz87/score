import { accessSync, constants, statSync } from 'node:fs'
import { confinedCommand, confinementProblem } from '../runtimes/confine/args.ts'
import type { FoundBwrap } from '../runtimes/confine/find-bwrap.ts'
import { probeConfinement, type ProbeDeps } from '../runtimes/confine/probe.ts'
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

/** Never throws. */
export async function probeDesk(deps: DeskProbeDeps): Promise<DeskReady> {
  const { programs, forbidden, isProgram = canRun, probe = probeConfinement } = deps
  const no = (reason: string): DeskReady => ({ ready: false, reason })
  const bwrap = deps.bwrap()
  if (!bwrap.ok) return no(bwrap.reason)
  if (!isProgram(programs.browser)) return no('Google Chrome isn’t installed.')
  if (!isProgram(programs.screen)) return no('TigerVNC’s Xvnc isn’t installed.')
  if (!isProgram(programs.node) || deps.python() === null)
    return no('Score can’t start programs in a way that it can surely end.')
  if (!deps.limited()) return no('This computer can’t limit how much memory a screen takes.')
  for (const desk of ['agent', SHARED_DESK]) {
    const shown = shownToDesks(programs, desk)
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
