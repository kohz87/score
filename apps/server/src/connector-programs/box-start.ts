import { randomUUID } from 'node:crypto'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { DeskUnits } from '../desks/box/desk-units.ts'
import {
  confinedCommand,
  confinementProblem,
  DEFAULT_PATH,
  type Confinement,
} from '../runtimes/confine/args.ts'
import type { FoundBwrap } from '../runtimes/confine/find-bwrap.ts'
import { keyFiles, noKeysFilter } from '../runtimes/confine/no-keys.ts'
import { closeBound, openBound } from '../runtimes/confine/open-bound.ts'
import type { LocalProcess, Processes } from '../runtimes/score/sandbox/local-ending.ts'
import { readStatus } from '../runtimes/score/sandbox/local-run.ts'
import {
  HELD,
  heldHelper,
  type HeldChild,
  type StartHeld,
} from '../runtimes/score/sandbox/start-process.ts'
import { isInside } from '../workspace/policy.ts'
import type { ProgramPlace } from './place.ts'
import type { ProgramRuns } from './store.ts'
import { ProgramError, type StartsWith } from './types.ts'

// One box for one program: bwrap, as for desks, without any network of its own, in a unit with limits, held back until its row
// is stored. What can't be confined or limited isn't started at all.

export const PROGRAM_IN_BOX = fileURLToPath(new URL('./box/program.mjs', import.meta.url))
const PROXY_PORT = 3128
const PYTHON = '/usr/bin/python3'

export interface BoxDeps {
  start: StartHeld
  bwrap(): FoundBwrap
  /** `pdeathsigSupport().python`: runs the helper that waits for the row. */
  python(): string | null
  /** Every folder no program may see, in all its forms. */
  forbidden: readonly string[]
  /** Node's own full real path. */
  node: string
  runs: Pick<ProgramRuns, 'made'>
  processes: Processes
  units: Pick<DeskUnits, 'ready' | 'wrap' | 'nameOf'>
}

/** What runs in a box, and what it sees beside its own folder. */
export interface BoxPlan {
  id: string
  place: Pick<ProgramPlace, 'way' | 'socket'>
  /** The one folder of its own it can write in. It is its HOME. */
  own: string
  starts: StartsWith
  args: readonly string[]
  /** Full path of its code; null: a program of this computer. */
  code: string | null
  /** Whether Score's web proxy listens at `place.socket`. */
  internet: boolean
  /** Folders a person added, by their real paths. */
  folders: readonly { path: string; write: boolean }[]
  /** More to show read-only: what fetches code. */
  shown?: readonly string[]
  /** Variables that Score sets itself. No secret: they stand in the command. */
  env?: Readonly<Record<string, string>>
  /** The person's variables. They go in by the program's input alone. */
  values: Readonly<Record<string, string>>
}

export interface ProgramBox {
  target: LocalProcess
  onOutput: HeldChild['onOutput']
  say(text: string | null): void
  /** Never rejects. */
  ended: Promise<number | null>
  /** Lets go of its pipes. */
  release(): void
}

const uniqueOutsideUsr = (paths: readonly string[]) =>
  [...new Set(paths)].filter((path) => !isInside('/usr', path))

export function boxConfinement(plan: BoxPlan, node: string): Confinement {
  const { starts, code, own, internet, place } = plan
  // A program of this computer keeps its own full name, also beside a copied folder.
  const file = starts.file !== null && code !== null ? resolve(code, starts.file) : starts.file
  const proxy = `http://127.0.0.1:${PROXY_PORT}`
  const runtime = { node, python: PYTHON }
  const words = [
    ...(starts.with === 'itself' ? [] : [runtime[starts.with]]),
    ...(file === null ? [] : [file]),
    ...plan.args,
  ]
  const inside = {
    file: words[0]!,
    args: words.slice(1),
    cwd: code ?? own,
    env: {
      ...{ PATH: `${dirname(node)}:${DEFAULT_PATH}`, HOME: own, TMPDIR: '/tmp', LANG: 'C.UTF-8' },
      // Neither Python nor Node (`box/program.mjs`) loads what lies in HOME: an earlier version could have put it there.
      ...{ PYTHONNOUSERSITE: '1', PYTHONDONTWRITEBYTECODE: '1' },
      // Else a module is looked for in the folder it starts in, which is its own one then.
      ...(code === null && { PYTHONSAFEPATH: '1' }),
      ...(starts.with === 'python' && code !== null && { PYTHONPATH: code }),
      ...(internet && {
        ...{ HTTP_PROXY: proxy, HTTPS_PROXY: proxy, http_proxy: proxy, https_proxy: proxy },
        ...{ NO_PROXY: '', no_proxy: '', NODE_USE_ENV_PROXY: '1' },
      }),
      ...plan.env,
    },
    proxy: internet ? { port: PROXY_PORT, socket: place.socket } : null,
  }
  return {
    program: node,
    args: [PROGRAM_IN_BOX, JSON.stringify(inside)],
    programFolders: uniqueOutsideUsr([
      ...[dirname(node), dirname(PROGRAM_IN_BOX), ...(plan.shown ?? [])],
      ...(code === null ? [] : [code]),
      ...(internet ? [place.way] : []),
      ...plan.folders.filter(({ write }) => !write).map(({ path }) => path),
    ]),
    writableFolders: plan.folders.filter(({ write }) => write).map(({ path }) => path),
    workspace: own,
    workspaceWritable: true,
    network: false,
    resolvConf: null,
    home: '/home/connector',
    env: { PATH: DEFAULT_PATH, LANG: 'C.UTF-8' },
  }
}

const NOT_BEGUN = 'The box for this program couldn’t be started.'

/** Throws `ProgramError` when nothing was started; then there is no row either. Nothing is awaited before the start. */
export function startProgram(
  plan: BoxPlan,
  deps: BoxDeps,
  /** For what isn't a connector. The same rules look at it (`confinementProblem`). */
  confinement: Confinement = boxConfinement(plan, deps.node),
): ProgramBox {
  const bwrap = deps.bwrap()
  const python = deps.python()
  if (!bwrap.ok) throw new ProgramError(bwrap.reason)
  if (python === null) throw new ProgramError(NOT_BEGUN)
  if (!deps.units.ready())
    throw new ProgramError('This computer can’t limit how much memory a program takes.')
  const id = randomUUID()
  const child = hold(id, bwrap.path, python, confinement, deps)
  if (child.identity === null) {
    child.kill()
    throw new ProgramError(NOT_BEGUN)
  }
  const target: LocalProcess = { id, runId: plan.id, processes: [child.identity] }
  try {
    deps.runs.made({ id, runId: plan.id, process: child.identity, unit: deps.units.nameOf(id) })
  } catch {
    // The helper still waits; without its byte it runs nothing.
    child.kill()
    throw new ProgramError('The start couldn’t be stored, so nothing was started.')
  }
  let inside: number | null = null
  child.onStatus((text) => {
    const known = inside
    inside = readStatus(text).inside
    if (known !== null || inside === null) return
    // It may have ended before this is read, and its number may be a stranger's by now.
    const startTime = deps.processes.startOf(inside, target.processes[0]!.pid)
    if (startTime !== null) target.processes.push({ pid: inside, startTime })
  })
  const values = JSON.stringify(plan.values)
  child.say!(String(Buffer.byteLength(values)).padStart(8, '0') + values)
  child.go()
  return {
    ...{ target, ended: child.ended, onOutput: (listener) => child.onOutput(listener) },
    say: (text) => child.say!(text),
    release: () => child.kill(),
  }
}

function hold(
  id: string,
  bwrap: string,
  python: string,
  shown: Confinement,
  deps: BoxDeps,
): HeldChild {
  // Neither a connector's program nor an app may use the keys of the person's session (LD-23).
  const confinement = { ...shown, noKeys: keyFiles() }
  const filter = noKeysFilter()
  if (!filter)
    throw new ProgramError('Score can’t close the box for programs on this kind of processor.')
  const refused = () => confinementProblem(confinement, deps.forbidden)
  let open: number[]
  try {
    open = openBound(confinement)
  } catch {
    throw new ProgramError(refused() ?? NOT_BEGUN)
  }
  try {
    const problem = refused()
    if (problem !== null) throw new ProgramError(problem)
    const { file, args, env } = deps.units.wrap(id, confinedCommand(bwrap, confinement, HELD))
    return deps.start(python, [...heldHelper(open, filter), file, ...args], {
      ...{ env, open, filter, talk: true },
    })
  } finally {
    closeBound(open)
  }
}
