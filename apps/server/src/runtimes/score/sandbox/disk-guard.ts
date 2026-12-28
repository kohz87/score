import fs from 'node:fs/promises'
import path from 'node:path'
import { WorkspaceAccess } from '../../../workspace/workspace-access.ts'
import type { SandboxEnd } from '../tools/sandbox.ts'
import type { Clock } from '../types.ts'
import { waited } from './docker-client.ts'

// Ends a command whose folder grows past the limit, or that fills the disk (R3-4i). It looks now and then, so a command can
// write a little more than the limit before it is ended; what it wrote stays, for whoever cleans up.

const GB = 1024 ** 3
export const WORKSPACE_MAX_GB = 5
/** Free space that commands leave alone. */
export const DISK_FREE_MIN_BYTES = 5 * GB
/**
 * What a command may add when the folder is over the limit, or the disk nearly full, before it begins. Without it no command
 * could run there any more, nor one that cleans up.
 */
export const SLACK_BYTES = 64 * 1024 ** 2
export const FREE_EVERY_MS = 1_000
/** Between two looks at the whole folder; a large one is left alone for four times as long as looking took. */
export const SIZE_EVERY_MS = 5_000

export interface Disk {
  /** Bytes that this computer's user can still write where the folder is. */
  free(folder: string): Promise<number>
  /** Bytes on the disk of everything in the folder. */
  size(folder: string, signal: AbortSignal): Promise<number>
}

export interface DiskGuard {
  /** Runs the command with a signal that also ends it when it wrote too much; the answer then says so. */
  around(
    folder: string,
    signal: AbortSignal,
    run: (signal: AbortSignal) => Promise<SandboxEnd>,
  ): Promise<SandboxEnd>
}

export const folderFull = (maxBytes: number): string =>
  `This folder is over its limit of ${maxBytes / GB} GB, so Score stopped the command. Delete what isn’t needed. A person can raise the limit with SCORE_WORKSPACE_MAX_GB.`
export const DISK_FULL = `This computer has less than ${DISK_FREE_MIN_BYTES / GB} GB of free space left, so Score stopped the command. Delete what isn’t needed.`

export function createDiskGuard(deps: {
  clock: Clock
  maxBytes: number
  onError(this: void, error: unknown): void
  disk?: Disk
}): DiskGuard {
  const { clock, maxBytes, onError, disk = realDisk } = deps
  return {
    async around(folder, signal, run) {
      const over = new AbortController()
      const full = new AbortController()
      let why: string | null = null
      const stop = (reason: string) => {
        why ??= reason
        full.abort()
      }
      const ended = () => over.signal.aborted || full.signal.aborted

      async function watchFree(): Promise<void> {
        const least = Math.min(DISK_FREE_MIN_BYTES, (await disk.free(folder)) - SLACK_BYTES)
        while (await waited(clock, FREE_EVERY_MS, over.signal)) {
          if ((await disk.free(folder)) < least && !ended()) return stop(DISK_FULL)
        }
      }
      async function watchSize(): Promise<void> {
        let most: number | null = null
        do {
          const began = clock.now()
          const size = await disk.size(folder, over.signal)
          if (ended()) return
          most ??= size > maxBytes ? size + SLACK_BYTES : maxBytes
          if (size > most) return stop(folderFull(maxBytes))
          const pause = Math.max(SIZE_EVERY_MS, 4 * (clock.now() - began))
          if (!(await waited(clock, pause, over.signal))) return
        } while (!ended())
      }

      // Without an answer about the disk the command runs on: it is a limit, not a wall.
      const failed = (error: unknown) => void (over.signal.aborted || onError(error))
      // The first look at the free space is before the command's first byte.
      const free = watchFree().catch(failed)
      const size = watchSize().catch(failed)
      try {
        const end = await run(AbortSignal.any([signal, full.signal]))
        return end.kind === 'stopped' && why !== null && !signal.aborted ? { ...end, why } : end
      } finally {
        over.abort()
        await Promise.all([free, size])
      }
    },
  }
}

/** Looked at together. */
const TOGETHER = 32

/** Never follows a link, and counts a file with several names once. What can't be read counts as nothing. */
export async function sizeOf(root: string, signal: AbortSignal, eachAtLeast = 0): Promise<number> {
  const access = new WorkspaceAccess(root, [])
  const counted = new Set<string>()
  const folders = [root]
  let bytes = 0
  while (folders.length > 0 && !signal.aborted) {
    const folder = folders.pop()!
    const dir = await access.acquireDir(folder).catch(() => null)
    if (dir === null) continue
    const look = async (name: string) => {
      const st = await fs.lstat(`${dir.base}/${name}`).catch(() => null)
      if (st === null) return
      if (st.isDirectory()) folders.push(path.join(folder, name))
      else if (st.nlink > 1) {
        const file = `${st.dev} ${st.ino}`
        if (counted.has(file)) return
        counted.add(file)
      }
      // What it takes on the disk: a file can say that it is larger than it is.
      bytes += Math.max(st.blocks * 512, eachAtLeast)
    }
    try {
      let some: string[] = []
      for await (const { name } of await fs.opendir(dir.base, { bufferSize: 512 })) {
        if (signal.aborted) break
        if (some.push(name) < TOGETHER) continue
        await Promise.all(some.map(look))
        some = []
      }
      await Promise.all(some.map(look))
    } catch {
      // Gone meanwhile.
    } finally {
      await dir.close()
    }
  }
  return bytes
}

export const realDisk: Disk = {
  async free(folder) {
    const { bavail, bsize } = await fs.statfs(folder)
    return bavail * bsize
  },
  size: (folder, signal) => sizeOf(folder, signal),
}
