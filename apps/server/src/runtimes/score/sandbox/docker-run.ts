import { randomUUID } from 'node:crypto'
import type { FileRequest } from '../tools/file-request-types.ts'
import { SHELL_TIMEOUT_MAX_MS } from '../tools/limits.ts'
import type { SandboxEnd, SandboxOwner, SandboxProgram, SandboxRequest } from '../tools/sandbox.ts'
import { createPieces, PIECE_MS } from './clean-pieces.ts'
import {
  containerName,
  createArgs,
  isContainerId,
  startArgs,
  stateArgs,
  type DockerTarget,
} from './docker-args.ts'
import type { FolderWatch } from '../made-files/watch.ts'
import type { DiskGuard } from './disk-guard.ts'
import { askDocker, keepOutput, startDocker, waited, type DockerClient } from './docker-client.ts'
import { abortOf, createLiveRuns, UNAVAILABLE, type DockerSandbox } from './live-runs.ts'
import { createRemover } from './removal.ts'
import { hasHooks } from './workspace-hooks.ts'

// One command, one new container, removed afterwards (RT-runtime.md 7.3). What can't run here runs nowhere.

export interface SandboxStore {
  /** Committed, and safe from a power cut, before it returns. */
  made(row: SandboxOwner & { id: string; containerId: string }): void
  /** Nothing when there is no such open row. */
  gone(id: string): void
}

export interface DockerDeps extends DockerClient {
  store: SandboxStore
  installationId: string
  /** `workspace/policy.ts`: the real path, or it throws. */
  checkRoot(folder: string): Promise<string>
  runIsOpen(runId: string): boolean
  /** Whether a person's command is still to run. */
  commandIsOpen(codeCommandId: string): boolean
  image(): DockerTarget['image'] | null
  /** Who Score runs as, so that files in the workspace keep their owner. */
  user: { uid: number; gid: number }
  /** `fileProgram` of `tools/file-script.ts`: `requestId` is in the word its answer begins with. */
  fileProgram(
    request: FileRequest,
    requestId: string,
  ): { program: readonly string[]; stdin: Buffer }
  /** `cleanUp`: until Docker has listed what an earlier server left, a new container could be taken for one of those. */
  leftoversListed(): boolean
  watch?: FolderWatch
  guard?: DiskGuard
}

export const OUTPUT_MAX_BYTES = 1024 * 1024
export const CREATE_TIMEOUT_MS = 30_000
const STATE_TIMEOUT_MS = 10_000

const NOTHING = Buffer.alloc(0)
const STATE = /^(\S+) (created|running|paused|restarting|removing|exited|dead) (\d{1,3})$/

export function createDockerSandbox(deps: DockerDeps): DockerSandbox {
  const remover = createRemover(deps, (id) => deps.store.gone(id))

  /**
   * What the program's exit code was. The code of `docker start` isn't enough: 1 is also its word for "it never started"
   * or "I lost the connection", and a program can print Docker's own error texts.
   */
  async function codeOf(
    containerId: string,
    code: number | null,
    output: { out: Buffer; err: Buffer },
  ): Promise<number | 'never started' | 'unknown'> {
    if (code === 0) return 0
    const answer = await askDocker(deps, stateArgs(containerId), STATE_TIMEOUT_MS)
    const [, startedAt, state, exitCode] =
      (answer?.code === 0 && STATE.exec(answer.out.trim())) || []
    if (startedAt?.startsWith('0001-01-01T')) return 'never started'
    if (startedAt !== undefined)
      return state === 'exited' || state === 'dead' ? Number(exitCode) : 'unknown'
    const missing = `no such container: ${containerId}`
    return output.out.length === 0 &&
      answer?.err.toLowerCase().includes(missing) &&
      output.err.toString('utf8').toLowerCase().includes(missing)
      ? 'never started'
      : 'unknown'
  }

  /** Starts the container and stays with it to its end, the time limit or Stop. Never throws: something may have run. */
  async function attach(
    containerId: string,
    stdin: Buffer,
    { timeoutMs, onPiece }: SandboxRequest,
    signal: AbortSignal,
  ): Promise<{ end: SandboxEnd; leave(): void }> {
    const child = startDocker(deps, startArgs(containerId), stdin)
    if (child === null) return { end: UNAVAILABLE, leave: () => undefined }
    const pieces = onPiece ? createPieces(onPiece) : null
    const output = keepOutput(child, OUTPUT_MAX_BYTES, pieces?.take)
    const timer = new AbortController()
    const sayOnTheWay = async () => {
      while (pieces && (await waited(deps.clock, PIECE_MS, timer.signal))) pieces.flush()
    }
    void sayOnTheWay()
    const why = await Promise.race([
      child.ended.then((code) => ({ code })),
      waited(deps.clock, Math.min(timeoutMs, SHELL_TIMEOUT_MAX_MS), timer.signal).then(
        () => 'timeout' as const,
      ),
      abortOf(signal).then(() => 'stopped' as const),
    ])
    timer.abort()
    const { out, err, cut } = output()
    const leave = () => child.kill()
    const said = (end: Exclude<SandboxEnd, { kind: 'unavailable' }>) => {
      pieces?.end(end.cut)
      return { end: pieces ? { ...end, out: NOTHING, err: NOTHING } : end, leave }
    }
    if (typeof why === 'string') return said({ kind: why, out, err, cut: true })
    const code = await codeOf(containerId, why.code, { out, err })
    if (code === 'never started') return { end: UNAVAILABLE, leave }
    // It ran, or may have: `unavailable` would say that nothing did.
    if (code === 'unknown') return said({ kind: 'stopped', out, err, cut: true })
    return said({ kind: 'exited', code, out, err, cut })
  }

  function programOf(
    asked: SandboxProgram,
    requestId: string,
  ): { program: readonly string[]; stdin: Buffer } {
    if (asked.kind === 'shell') return { program: ['/bin/sh', '-c', asked.command], stdin: NOTHING }
    if (asked.kind === 'files') return deps.fileProgram(asked.request, requestId)
    return { program: asked.args, stdin: asked.stdin }
  }

  /** What it throws is thrown before the start, so nothing ran. */
  async function execute(request: SandboxRequest, signal: AbortSignal): Promise<SandboxEnd> {
    const { for: owner, place, program: asked } = request
    const image = deps.image()
    if (place.sandbox !== 'docker' || image === null || !deps.leftoversListed()) return UNAVAILABLE
    if (owner.codeCommandId !== undefined && place.network) return UNAVAILABLE
    // Links are followed now, for every command. Another folder than the one that was allowed is another call.
    const folder = await deps.checkRoot(place.folder)
    if (folder !== place.folder) return UNAVAILABLE
    const { program, stdin } = programOf(asked, request.requestId)
    const id = randomUUID()
    const target: DockerTarget = {
      installationId: deps.installationId,
      sandboxId: id,
      image,
      folder,
      hooksReadOnly: await hasHooks(folder),
      network: place.network,
      ...deps.user,
    }
    const made = await askDocker(deps, createArgs(target, program), CREATE_TIMEOUT_MS)
    const containerId = made?.out.trim() ?? ''
    if (made?.code !== 0 || !isContainerId(containerId)) {
      // It may be made all the same, later than Score waited.
      remover.removeNamed(containerName(deps.installationId, id))
      return UNAVAILABLE
    }

    let leave = () => undefined as void
    try {
      deps.store.made({ id, ...owner, containerId })
      // Nothing is awaited from here to the start.
      const isOpen =
        owner.codeCommandId === undefined
          ? deps.runIsOpen(owner.runId)
          : deps.commandIsOpen(owner.codeCommandId)
      if (signal.aborted || !isOpen)
        return { kind: 'stopped', out: NOTHING, err: NOTHING, cut: true }
      const attached = await attach(containerId, stdin, request, signal)
      leave = attached.leave
      return attached.end
    } finally {
      const { runId = null, codeCommandId } = owner
      await remover.end({ id, runId, codeCommandId, containerId })
      leave()
    }
  }

  return createLiveRuns(deps.clock, remover, execute, deps.watch, deps.guard)
}
