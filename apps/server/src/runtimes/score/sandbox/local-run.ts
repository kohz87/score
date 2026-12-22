import { randomUUID } from 'node:crypto'
import { dirname, join } from 'node:path'
import { z } from 'zod'
import { isInside } from '../../../workspace/policy.ts'
import { PDEATHSIG_SCRIPT } from '../../coding/pdeathsig-exec.ts'
import {
  confinedCommand,
  confinementProblem,
  DEFAULT_PATH,
  realResolvConf,
  type Confinement,
} from '../../confine/args.ts'
import type { FoundBwrap } from '../../confine/find-bwrap.ts'
import { closeBound, openBound } from '../../confine/open-bound.ts'
import type { ConfinementState } from '../../confine/state.ts'
import { answerWord, encodeRequest } from '../tools/file-request.ts'
import { FILE_PROGRAM_ARGS } from '../tools/file-script.ts'
import { SHELL_TIMEOUT_MAX_MS } from '../tools/limits.ts'
import type { SandboxEnd, SandboxRequest } from '../tools/sandbox.ts'
import type { Clock } from '../types.ts'
import { keepOutput, waited } from './docker-client.ts'
import { OUTPUT_MAX_BYTES, STOP_WAIT_MS, type DockerSandbox } from './docker-run.ts'
import { createEnder, type LocalProcess, type Processes } from './local-ending.ts'
import type { LocalStore } from './local-store.ts'
import { withLimits, type Command, type LocalUnits } from './local-unit.ts'
import { HELD, type HeldChild, type StartHeld } from './start-process.ts'
import { hasHooks } from './workspace-hooks.ts'

// One command, one new bwrap sandbox on this computer (RT-runtime.md 7.4). What can't be confined isn't run at all.

export interface LocalDeps {
  start: StartHeld
  /** `confinementState`: asked for every command. */
  confinement(): Readonly<ConfinementState>
  bwrap(): FoundBwrap
  /** `pdeathsigSupport().python`: runs the helper that waits for the row. */
  python(): string | null
  /** Every folder no program may see, in all its forms, as the probe got it. */
  forbidden: readonly string[]
  /** `localPrograms`: full real paths. */
  programs: { shell: string; node: string }
  /** `workspace/policy.ts`: the real path, or it throws. */
  checkRoot(folder: string): Promise<string>
  runIsOpen(runId: string): boolean
  /** `cleanUpLocal`: until then a new unit could be taken for one that an earlier server left. */
  leftoversListed(): boolean
  store: Pick<LocalStore, 'made' | 'gone'>
  processes: Processes
  units: Pick<LocalUnits, 'ready' | 'wrap'>
  clock: Clock
}

const NOTHING = Buffer.alloc(0)
const UNAVAILABLE: SandboxEnd = { kind: 'unavailable' }
const STOPPED: SandboxEnd = { kind: 'stopped', out: NOTHING, err: NOTHING, cut: true }

const Status = z.object({ 'child-pid': z.number().int(), 'exit-code': z.number().int() }).partial()

/** What bwrap has said so far: the first process inside, and the program's own exit code. Half a line isn't read. */
export function readStatus(text: string): { inside: number | null; code: number | null } {
  const said = { inside: null as number | null, code: null as number | null }
  for (const line of text.split('\n').slice(0, -1))
    try {
      const status = Status.parse(JSON.parse(line))
      said.inside ??= status['child-pid'] ?? null
      said.code ??= status['exit-code'] ?? null
    } catch {
      // Not a line of bwrap's.
    }
  return said
}

const abortOf = (signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    if (signal.aborted) resolve()
    else signal.addEventListener('abort', () => resolve(), { once: true })
  })

export function createLocalSandbox(deps: LocalDeps): DockerSandbox {
  const ender = createEnder(deps, (id) => deps.store.gone(id))
  const live = new Set<{ runId: string; stop: AbortController; over: Promise<void> }>()

  function confinementOf(
    { place, program: asked, requestId }: SandboxRequest,
    hooks: boolean,
  ): { confinement: Confinement; stdin?: Buffer } {
    const { shell, node } = deps.programs
    const files = asked.kind === 'files'
    const nodeFolder = dirname(node)
    const program = files
      ? { program: node, args: FILE_PROGRAM_ARGS }
      : { program: shell, args: ['-c', asked.command] }
    return {
      confinement: {
        ...(deps.units.ready() ? program : withLimits(program.program, program.args)),
        programFolders: files && !isInside('/usr', nodeFolder) ? [nodeFolder] : [],
        workspace: place.folder,
        workspaceWritable: true,
        emptyInside: hooks ? [join(place.folder, '.git', 'hooks')] : [],
        network: place.network,
        resolvConf: place.network ? realResolvConf() : null,
        home: '/tmp',
        env: { PATH: DEFAULT_PATH, LANG: 'C.UTF-8' },
      },
      ...(files
        ? { stdin: encodeRequest(asked.request, answerWord(requestId), place.folder) }
        : {}),
    }
  }

  /** Starts the helper that waits. Everything it will need is open by then, and it runs nothing yet. */
  function hold(
    id: string,
    bwrap: string,
    python: string,
    request: SandboxRequest,
    hooks: boolean,
  ) {
    const { confinement, stdin } = confinementOf(request, hooks)
    const open = openBound(confinement)
    try {
      if (confinementProblem(confinement, deps.forbidden) !== null) return null
      const bare: Command = confinedCommand(bwrap, confinement, HELD)
      const { file, args, env } = deps.units.ready() ? deps.units.wrap(id, bare) : bare
      const helper = ['-I', PDEATHSIG_SCRIPT, String(process.pid), String(HELD.gate), '--']
      return deps.start(python, [...helper, file, ...args], {
        env,
        open,
        ...(stdin ? { stdin } : {}),
      })
    } finally {
      closeBound(open)
    }
  }

  /** Lets it run and stays with it to its end, the time limit or Stop. */
  async function attend(
    child: HeldChild,
    target: LocalProcess,
    timeoutMs: number,
    signal: AbortSignal,
  ): Promise<SandboxEnd> {
    const output = keepOutput(child, OUTPUT_MAX_BYTES)
    let said = readStatus('')
    child.onStatus((text) => {
      const known = said.inside
      said = readStatus(text)
      if (known !== null || said.inside === null) return
      const startTime = deps.processes.startOf(said.inside)
      if (startTime !== null) target.processes.push({ pid: said.inside, startTime })
    })
    child.go()
    const timer = new AbortController()
    const why = await Promise.race([
      child.ended.then((code) => ({ code })),
      waited(deps.clock, Math.min(timeoutMs, SHELL_TIMEOUT_MAX_MS), timer.signal).then(
        () => 'timeout' as const,
      ),
      abortOf(signal).then(() => 'stopped' as const),
    ])
    timer.abort()
    const { out, err, cut } = output()
    if (typeof why === 'string') return { kind: why, out, err, cut: true }
    if (said.code !== null) return { kind: 'exited', code: said.code, out, err, cut }
    // bwrap says the code of every program it began. Without one, 1 is its own word for "I couldn't begin it".
    if (said.inside === null || why.code === 1) return UNAVAILABLE
    // It was killed from outside, by the memory limit for one. Something may have run.
    return { kind: 'stopped', out, err, cut: true }
  }

  /** What it throws is thrown before the start, so nothing ran. */
  async function execute(request: SandboxRequest, signal: AbortSignal): Promise<SandboxEnd> {
    const { runId, agentId, place } = request
    if (place.sandbox !== 'local' || !deps.leftoversListed()) return UNAVAILABLE
    // Links are followed now, for every command. Another folder than the one that was allowed is another call.
    if ((await deps.checkRoot(place.folder)) !== place.folder) return UNAVAILABLE
    const hooks = await hasHooks(place.folder)

    // Nothing is awaited from here to the start.
    const state = deps.confinement()
    const bwrap = deps.bwrap()
    const python = deps.python()
    if (!(place.network ? state.networkOn : state.networkOff).passed) return UNAVAILABLE
    if (!bwrap.ok || python === null) return UNAVAILABLE
    const id = randomUUID()
    const child = hold(id, bwrap.path, python, request, hooks)
    if (child === null) return UNAVAILABLE
    if (child.identity === null) {
      child.kill()
      return UNAVAILABLE
    }
    const target: LocalProcess = { id, runId, processes: [child.identity] }
    try {
      deps.store.made({ id, runId, agentId, process: child.identity })
      if (signal.aborted || !deps.runIsOpen(runId)) return STOPPED
      return await attend(child, target, request.timeoutMs, signal)
    } finally {
      await ender.end(target)
      child.kill()
    }
  }

  return {
    async run(request) {
      const stop = new AbortController()
      const { promise: over, resolve } = Promise.withResolvers<void>()
      const entry = { runId: request.runId, stop, over }
      live.add(entry)
      try {
        return await execute(request, AbortSignal.any([request.signal, stop.signal]))
      } catch {
        return UNAVAILABLE
      } finally {
        live.delete(entry)
        resolve()
      }
    },

    async stop(runId) {
      const left = ender.openOf(runId)
      const running = [...live].filter((entry) => entry.runId === runId)
      for (const entry of running) entry.stop.abort()
      const timer = new AbortController()
      const all = Promise.all([
        ...running.map((entry) => entry.over),
        ...left.map((target) => ender.end(target)),
      ])
      const inTime = await Promise.race([
        all.then(() => true),
        waited(deps.clock, STOP_WAIT_MS, timer.signal).then(() => false),
      ])
      timer.abort()
      return inTime && ender.openOf(runId).length === 0 ? 'stopped' : 'unconfirmed'
    },

    close: () => ender.close(),
  }
}
