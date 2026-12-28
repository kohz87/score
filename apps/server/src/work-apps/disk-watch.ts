import type { Disk } from '../runtimes/score/sandbox/disk-guard.ts'
import { waited } from '../runtimes/score/sandbox/docker-client.ts'
import type { Clock } from '../runtimes/score/types.ts'

// The disk while an app runs (decision 252). What the app keeps for itself is in memory, which its box limits, and the kernel holds
// each file to `FILE_MAX_BYTES`. The goal's copy and its database have to stay, so they are on the disk, and without root nothing can
// give a folder a fixed size there. So Score looks often, and leaves enough room for what is written between two looks.

const GB = 1024 ** 3
export const FREE_TO_START_BYTES = 10 * GB
export const FREE_LEFT_BYTES = 8 * GB
/** Of one file, also a hidden or an endless log: the kernel ends the program that writes more. */
export const FILE_MAX_BYTES = 2 * GB
/** What one start may add to the copy or to the database. */
export const GROWS_MAX_BYTES = 3 * GB
export const FREE_EVERY_MS = 250
const SIZE_EVERY_MS = 5_000

export const TOO_FULL = `This computer has less than ${FREE_TO_START_BYTES / GB} GB of free space, so Score starts no app. A person has to make room.`
export const DISK_LOW = `This computer has less than ${FREE_LEFT_BYTES / GB} GB of free space left, so Score stopped it.`
export const GREW = `It wrote more than ${GROWS_MAX_BYTES / GB} GB, so Score stopped it.`

/** Until `signal` is over. `stop` is called at most once for each folder and reason. */
export function watchDisk({
  disk,
  clock,
  folders,
  signal,
  stop,
  onError,
}: {
  disk: Disk
  clock: Clock
  folders: readonly string[]
  signal: AbortSignal
  stop(why: string): void
  onError(this: void, error: unknown): void
}): void {
  async function free(folder: string): Promise<void> {
    do {
      if ((await disk.free(folder)) < FREE_LEFT_BYTES && !signal.aborted) return stop(DISK_LOW)
    } while (await waited(clock, FREE_EVERY_MS, signal))
  }
  async function size(folder: string): Promise<void> {
    let first: number | null = null
    for (let pause = 0; await waited(clock, pause, signal);) {
      const began = clock.now()
      const now = await disk.size(folder, signal)
      if (signal.aborted) return
      first ??= now
      if (now - first > GROWS_MAX_BYTES) return stop(GREW)
      pause = Math.max(SIZE_EVERY_MS, 4 * (clock.now() - began))
    }
  }
  const failed = (error: unknown) => void (signal.aborted || onError(error))
  for (const folder of folders) {
    void free(folder).catch(failed)
    void size(folder).catch(failed)
  }
}
