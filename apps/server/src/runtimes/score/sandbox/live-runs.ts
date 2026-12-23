import { randomUUID } from 'node:crypto'
import type { StopOutcome } from '../../../domain/engine/stop-outcome.ts'
import { withKeyedLock } from '../../../keyed-lock.ts'
import type { FolderWatch } from '../made-files/watch.ts'
import {
  asksTooMuch,
  type Sandbox,
  type SandboxEnd,
  type SandboxOwner,
  type SandboxRequest,
} from '../tools/sandbox.ts'
import type { Clock } from '../types.ts'
import { waited } from './docker-client.ts'
import type { DiskGuard } from './disk-guard.ts'
import type { OwnerField, UntilGone } from './until-gone.ts'

// The commands that run now, whatever their sandbox is made of, and Stop. Two helpers of a turn may ask for a command at the
// same time: in one folder they go one after another. The file tools don't wait: each write is whole and looks first whether
// the file changed. Another run in the same folder isn't waited for, nor is a person's command, which waits for no run.

export interface DockerSandbox extends Sandbox {
  /** Ends every sandbox of the run. `stopped` only when each is known to be gone. */
  stop(runId: string): Promise<Extract<StopOutcome, 'stopped' | 'unconfirmed'>>
  /** The same for a command that a person started. */
  stopCommand(codeCommandId: string): ReturnType<DockerSandbox['stop']>
  /** No more tries to remove what is left: the next start does it. Stop the runs first. */
  close(): void
}

export const STOP_WAIT_MS = 15_000
export const UNAVAILABLE: SandboxEnd = { kind: 'unavailable' }

const NOTHING = Buffer.alloc(0)
const STOPPED: SandboxEnd = { kind: 'stopped', out: NOTHING, err: NOTHING, cut: true }

export const abortOf = (signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    if (signal.aborted) resolve()
    else signal.addEventListener('abort', () => resolve(), { once: true })
  })

/** A run and a person's command can have the same id: which of the two it is goes with it, always. */
export const ownerOf = (owner: SandboxOwner): [id: string, of: OwnerField] =>
  owner.codeCommandId === undefined
    ? [owner.runId, 'runId']
    : [owner.codeCommandId, 'codeCommandId']

export function createLiveRuns<T>(
  clock: Clock,
  ending: UntilGone<T>,
  /** What it throws is thrown before the start, so nothing ran. */
  execute: (request: SandboxRequest, signal: AbortSignal) => Promise<SandboxEnd>,
  /**
   * Sees what a run's command does to its folder. Inside the lock, so that a command of the same run isn't counted with it.
   * A person's command has no step to write that down for.
   */
  watch?: FolderWatch,
  /** Ends a command, a person's too, that fills its folder or the disk. */
  guard?: DiskGuard,
): DockerSandbox {
  const id = randomUUID()
  const live = new Set<{ owner: string; stop: AbortController; over: Promise<void> }>()
  const stopAll = async (ownerId: string, of: OwnerField): ReturnType<DockerSandbox['stop']> => {
    const left = ending.openOf(ownerId, of)
    const running = [...live].filter((entry) => entry.owner === `${of}:${ownerId}`)
    for (const entry of running) entry.stop.abort()
    const timer = new AbortController()
    const all = Promise.all([
      ...running.map((entry) => entry.over),
      ...left.map((target) => ending.end(target)),
    ])
    const inTime = await Promise.race([
      all.then(() => true),
      waited(clock, STOP_WAIT_MS, timer.signal).then(() => false),
    ])
    timer.abort()
    return inTime && ending.openOf(ownerId, of).length === 0 ? 'stopped' : 'unconfirmed'
  }
  return {
    async run(request) {
      if (asksTooMuch(request)) return UNAVAILABLE
      const { place, program } = request
      const [ownerId, of] = ownerOf(request.for)
      const owner = `${of}:${ownerId}`
      const stop = new AbortController()
      const { promise: over, resolve } = Promise.withResolvers<void>()
      const entry = { owner, stop, over }
      live.add(entry)
      try {
        const signal = AbortSignal.any([request.signal, stop.signal])
        const begin = async () => {
          // The last command may have outlived its time limit: until it is known to be gone, it may still change the
          // workspace. One that is just being removed belongs to a helper beside this one, which waits for that itself.
          if (ending.leftOf(ownerId, of).length > 0) return UNAVAILABLE
          const start = () =>
            program.kind === 'files' || !guard
              ? execute(request, signal)
              : guard.around(place.folder, signal, (until) => execute(request, until))
          return program.kind === 'shell' && watch && of === 'runId'
            ? watch.around(request, start, () => ending.openOf(ownerId, of).length > 0)
            : start()
        }
        if (program.kind !== 'shell') return await begin()
        let begun = false
        const end = withKeyedLock(`score-shell:${id}:${owner}:${place.folder}`, async () => {
          if (signal.aborted) return STOPPED
          begun = true
          return begin()
        })
        // One that still waits ends at once with Stop, not with the command before it.
        return await Promise.race([end, abortOf(signal).then(() => (begun ? end : STOPPED))])
      } catch {
        return UNAVAILABLE
      } finally {
        live.delete(entry)
        resolve()
      }
    },

    stop: (runId) => stopAll(runId, 'runId'),
    stopCommand: (codeCommandId) => stopAll(codeCommandId, 'codeCommandId'),
    close: () => ending.close(),
  }
}
