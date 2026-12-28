import path from 'node:path'
import { HttpError } from '../../errors.ts'
import { DISK_FREE_MIN_BYTES, type Disk } from '../../runtimes/score/sandbox/disk-guard.ts'

/** The commits as a file twice, unpacked, and as files to work with. */
const TIMES = 4

/** Throws when a copy of `source` at `place`, or its next job, would leave too little space (decision 239). */
export async function assertRoom(
  { disk, home }: { disk: Disk; home: string },
  source: string,
  place: string,
  isNew: boolean,
): Promise<void> {
  const size = isNew ? await disk.size(path.join(source, '.git'), new AbortController().signal) : 0
  const needed = DISK_FREE_MIN_BYTES + TIMES * size
  const free = Math.min(...(await Promise.all([source, home, place].map((one) => disk.free(one)))))
  if (free >= needed) return
  const gb = (bytes: number, round: (n: number) => number) => round((bytes / 1024 ** 3) * 10) / 10
  throw new HttpError(
    ...([409, 'conflict'] as const),
    `There is too little space on the disk: ${gb(free, Math.floor)} GB are free, and Score wants ${gb(needed, Math.ceil)} GB for this. Nothing was changed.`,
  )
}
