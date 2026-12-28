import { readFileSync } from 'node:fs'
import { totalmem } from 'node:os'
import { basename } from 'node:path'
import { waited } from '../runtimes/score/sandbox/docker-client.ts'
import type { Clock } from '../runtimes/score/types.ts'

// The memory of an app (decision 254): none starts unless enough stays free for everything else on the computer, and when the kernel
// ends a program of one, Score reads in the app's own unit whose limit it was. What other programs do says nothing.

const GB = 1024 ** 3
/** For everything else on this computer, beside what the app may take. */
export const MEMORY_LEFT_GB = 8
const LOOK_EVERY_MS = 100

/** Whose limit was reached: the app's own, or that of all apps and desks or of the computer. */
export type MemoryEnd = 'own' | 'together'
export interface AppMemory {
  /** Bytes that this computer has now. */
  total(): number
  /** Bytes that programs can still get without swapping. */
  available(): number
  /** The kernel's folder of this unit, while a process with this number is in it. */
  folderOf(pid: number, unit: string): string | null
  /** Null: the kernel has ended nothing there, or the unit is gone. */
  endedIn(folder: string): MemoryEnd | null
}

export function readEnd(events: string): MemoryEnd | null {
  const count = (name: string) => Number(new RegExp(`^${name} (\\d+)$`, 'm').exec(events)?.[1] ?? 0)
  if (count('oom_kill') === 0) return null
  return count('oom') > 0 ? 'own' : 'together'
}
/** Null: it isn't there, or no more. */
function read(path: string): string | null {
  try {
    return readFileSync(path, 'utf8')
  } catch {
    return null
  }
}
export const appMemory: AppMemory = {
  total: totalmem,
  // Without an answer nothing starts.
  available: () =>
    Number(/^MemAvailable:\s+(\d+) kB$/m.exec(read('/proc/meminfo') ?? '')?.[1] ?? 0) * 1024,
  folderOf(pid, unit) {
    const path = /^0::(\/.*)$/m.exec(read(`/proc/${pid}/cgroup`) ?? '')?.[1]
    return path !== undefined && basename(path) === unit ? `/sys/fs/cgroup${path}` : null
  },
  endedIn: (folder) => readEnd(read(`${folder}/memory.events`) ?? ''),
}

export const needsGb = (shareGb: number): number => shareGb + MEMORY_LEFT_GB
/** Whether this computer could ever have enough. */
export const isTooSmall = ({ total }: Pick<AppMemory, 'total'>, shareGb: number): boolean =>
  total() < needsGb(shareGb) * GB
/** `starting`: with the others that start now, for those haven't taken theirs yet. Null: there is enough. */
export function shortOf(
  memory: Pick<AppMemory, 'available'>,
  shareGb: number,
  starting = 1,
): { freeGb: number; needsGb: number } | null {
  const needs = needsGb(shareGb * starting)
  const free = memory.available()
  return free >= needs * GB ? null : { freeGb: Math.floor(free / GB), needsGb: needs }
}

/** Until `signal` is over. `stop` is called at most once. */
export async function watchMemory(watch: {
  memory: AppMemory
  clock: Clock
  /** A process of the app's box, and the name of its unit. */
  pid: number
  unit: string
  signal: AbortSignal
  stop(end: MemoryEnd): void
}): Promise<void> {
  const { memory, clock, pid, unit, signal, stop } = watch
  let folder: string | null = null
  while (!signal.aborted) {
    folder ??= memory.folderOf(pid, unit)
    const end = folder === null ? null : memory.endedIn(folder)
    if (end !== null) return stop(end)
    await waited(clock, LOOK_EVERY_MS, signal)
  }
}
