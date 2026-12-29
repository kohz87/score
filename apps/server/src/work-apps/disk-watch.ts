import { realDisk, sizeOf, type Disk } from '../runtimes/score/sandbox/disk-guard.ts'
import { waited } from '../runtimes/score/sandbox/docker-client.ts'
import type { Clock } from '../runtimes/score/types.ts'
import { deletedBytes } from './deleted-files.ts'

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
/** What each name counts at least: an empty file takes a place on the disk too, and there is a last one. */
const NAME_BYTES = 4096
export const FREE_EVERY_MS = 250
const SIZE_EVERY_MS = 5_000

/** Null: an app may start with this much free space. */
export const diskShortOf = (free: number): { freeGb: number; needsGb: number } | null =>
  free >= FREE_TO_START_BYTES
    ? null
    : { freeGb: Math.floor(free / GB), needsGb: FREE_TO_START_BYTES / GB }
export const DISK_LOW = `This computer has less than ${FREE_LEFT_BYTES / GB} GB of free space left, so Score stopped it.`
export const GREW = `It wrote more than ${GROWS_MAX_BYTES / GB} GB, so Score stopped it.`

export interface AppDisk extends Disk {
  /** Bytes of files that have no name any more and that a program of this box still holds open. */
  deleted(pid: number, folders: readonly string[]): Promise<number>
}
export const appDisk: AppDisk = {
  free: realDisk.free,
  size: (folder, signal) => sizeOf(folder, signal, NAME_BYTES),
  deleted: deletedBytes,
}

/** Until `signal` is over. `stop` is called at most once for each folder and reason, and once for the files without a name. */
export function watchDisk({
  disk,
  clock,
  folders,
  pid,
  signal,
  stop,
  onError,
}: {
  disk: AppDisk
  clock: Clock
  folders: readonly string[]
  /** A process of the app's box. */
  pid: number
  signal: AbortSignal
  stop(why: string): void
  onError(this: void, error: unknown): void
}): void {
  async function free(folder: string): Promise<void> {
    do {
      if ((await disk.free(folder)) < FREE_LEFT_BYTES && !signal.aborted) return stop(DISK_LOW)
    } while (await waited(clock, FREE_EVERY_MS, signal))
  }
  async function grows(size: () => Promise<number>, before: number | null): Promise<void> {
    let first = before
    for (let pause = 0; await waited(clock, pause, signal);) {
      const began = clock.now()
      const now = await size()
      if (signal.aborted) return
      first ??= now
      if (now - first > GROWS_MAX_BYTES) return stop(GREW)
      pause = Math.max(SIZE_EVERY_MS, 4 * (clock.now() - began))
    }
  }
  const failed = (error: unknown) => void (signal.aborted || onError(error))
  for (const folder of folders) {
    void free(folder).catch(failed)
    void grows(() => disk.size(folder, signal), null).catch(failed)
  }
  void grows(() => disk.deleted(pid, folders), 0).catch(failed)
}
