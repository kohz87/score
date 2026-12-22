import { randomUUID } from 'node:crypto'
import type { StopOutcome } from '../../../domain/engine/stop-outcome.ts'
import type { FileRequest } from '../tools/file-request-types.ts'
import { SHELL_TIMEOUT_MAX_MS } from '../tools/limits.ts'
import type { Sandbox, SandboxEnd, SandboxRequest } from '../tools/sandbox.ts'
import {
  containerName,
  createArgs,
  isContainerId,
  startArgs,
  stateArgs,
  type DockerTarget,
} from './docker-args.ts'
import { askDocker, keepOutput, startDocker, waited, type DockerClient } from './docker-client.ts'
import { createRemover } from './removal.ts'
import { hasHooks } from './workspace-hooks.ts'

// One command, one new container, removed afterwards (RT-runtime.md 7.3). What can't run here runs nowhere.

export interface SandboxStore {
  /** Committed, and safe from a power cut, before it returns. */
  made(row: { id: string; runId: string; agentId: string; containerId: string }): void
  /** Nothing when there is no such open row. */
  gone(id: string): void
}

export interface DockerDeps extends DockerClient {
  store: SandboxStore
  installationId: string
  /** `workspace/policy.ts`: the real path, or it throws. */
  checkRoot(folder: string): Promise<string>
  runIsOpen(runId: string): boolean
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
}

export interface DockerSandbox extends Sandbox {
  /** Ends every sandbox of the run. `stopped` only when Docker says that each is gone. */
  stop(runId: string): Promise<Extract<StopOutcome, 'stopped' | 'unconfirmed'>>
  /** No more tries to remove what is left: the next start does it. Stop the runs first. */
  close(): void
}

export const OUTPUT_MAX_BYTES = 1024 * 1024
export const CREATE_TIMEOUT_MS = 30_000
const STATE_TIMEOUT_MS = 10_000
export const STOP_WAIT_MS = 15_000

const NOTHING = Buffer.alloc(0)
const UNAVAILABLE: SandboxEnd = { kind: 'unavailable' }
const STATE = /^(\S+) (created|running|paused|restarting|removing|exited|dead) (\d{1,3})$/

const abortOf = (signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    if (signal.aborted) resolve()
    else signal.addEventListener('abort', () => resolve(), { once: true })
  })

export function createDockerSandbox(deps: DockerDeps): DockerSandbox {
  const remover = createRemover(deps, (id) => deps.store.gone(id))
  const live = new Set<{ runId: string; stop: AbortController; over: Promise<void> }>()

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
    timeoutMs: number,
    signal: AbortSignal,
  ): Promise<{ end: SandboxEnd; leave(): void }> {
    const child = startDocker(deps, startArgs(containerId), stdin)
    if (child === null) return { end: UNAVAILABLE, leave: () => undefined }
    const output = keepOutput(child, OUTPUT_MAX_BYTES)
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
    const leave = () => child.kill()
    if (typeof why === 'string') return { end: { kind: why, out, err, cut: true }, leave }
    const code = await codeOf(containerId, why.code, { out, err })
    if (code === 'never started') return { end: UNAVAILABLE, leave }
    // It ran, or may have: `unavailable` would say that nothing did.
    if (code === 'unknown') return { end: { kind: 'stopped', out, err, cut: true }, leave }
    return { end: { kind: 'exited', code, out, err, cut }, leave }
  }

  /** What it throws is thrown before the start, so nothing ran. */
  async function execute(request: SandboxRequest, signal: AbortSignal): Promise<SandboxEnd> {
    const { runId, agentId, place, program: asked } = request
    const image = deps.image()
    if (place.sandbox !== 'docker' || image === null || !deps.leftoversListed()) return UNAVAILABLE
    // Links are followed now, for every command. Another folder than the one that was allowed is another call.
    const folder = await deps.checkRoot(place.folder)
    if (folder !== place.folder) return UNAVAILABLE
    const { program, stdin } =
      asked.kind === 'shell'
        ? { program: ['/bin/sh', '-c', asked.command], stdin: NOTHING }
        : deps.fileProgram(asked.request, request.requestId)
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
      deps.store.made({ id, runId, agentId, containerId })
      // Nothing is awaited from here to the start.
      if (signal.aborted || !deps.runIsOpen(runId))
        return { kind: 'stopped', out: NOTHING, err: NOTHING, cut: true }
      const attached = await attach(containerId, stdin, request.timeoutMs, signal)
      leave = attached.leave
      return attached.end
    } finally {
      await remover.remove({ id, runId, containerId })
      leave()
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
      const left = remover.openOf(runId)
      const running = [...live].filter((entry) => entry.runId === runId)
      for (const entry of running) entry.stop.abort()
      const timer = new AbortController()
      const all = Promise.all([
        ...running.map((entry) => entry.over),
        ...left.map((container) => remover.remove(container)),
      ])
      const inTime = await Promise.race([
        all.then(() => true),
        waited(deps.clock, STOP_WAIT_MS, timer.signal).then(() => false),
      ])
      timer.abort()
      return inTime && remover.openOf(runId).length === 0 ? 'stopped' : 'unconfirmed'
    },

    close: () => remover.close(),
  }
}
