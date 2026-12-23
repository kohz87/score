import type { ScoreDb } from '../../../db/index.ts'
import { differences, isWhole, lookAt, type LookLimits } from '../../../workspace/folder-look.ts'
import { waited } from '../sandbox/docker-client.ts'
import { retryMs } from '../sandbox/until-gone.ts'
import type { SandboxEnd, SandboxRequest } from '../tools/sandbox.ts'
import type { Clock } from '../types.ts'
import { recordFiles } from './record.ts'

// Which files a command made, changed or removed (RT.U1-22): a look at the folder before it and one after it, however it
// ended. The command's own words are never read. Whoever else changes the folder in that time is counted with it.

export interface FolderWatch {
  /**
   * Runs the command between two looks. `isLeft`: whether something of it may still be running after its end; then the
   * folder is looked at once more when that is over. What goes wrong with a look never changes the command's answer.
   */
  around(
    request: SandboxRequest,
    run: () => Promise<SandboxEnd>,
    isLeft: () => boolean,
  ): Promise<SandboxEnd>
  close(): void
}

/** The kernel's clock for files is a tick behind the one Score reads. */
const TICK_NS = 20_000_000n

export function createFolderWatch(deps: {
  db: ScoreDb
  clock: Clock
  onError(this: void, error: unknown): void
  limits?: LookLimits
}): FolderWatch {
  const { db, clock, onError, limits } = deps
  const closed = new AbortController()

  return {
    async around(request, run, isLeft) {
      const { folder } = request.place
      const startedNs = BigInt(Date.now()) * 1_000_000n - TICK_NS
      const before = await lookAt(folder, limits)
      const end = await run()
      // Nothing ran.
      if (end.kind === 'unavailable') return end
      const record = async () => {
        try {
          const after = await lookAt(folder, limits)
          recordFiles(db, {
            ...{ requestId: request.requestId, folder },
            at: new Date(clock.now()).toISOString(),
            files: differences(before, after, startedNs),
            more: !isWhole(before) || !isWhole(after),
          })
        } catch (error) {
          onError(error)
        }
      }
      const later = async () => {
        for (let n = 0; isLeft(); n += 1)
          if (!(await waited(clock, retryMs(n), closed.signal))) return
        await record()
      }
      await record()
      if (isLeft()) void later()
      return end
    },
    close: () => closed.abort(),
  }
}
