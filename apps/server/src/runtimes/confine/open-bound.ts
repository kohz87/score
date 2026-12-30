import { closeSync, openSync, readlinkSync, realpathSync } from 'node:fs'
import { boundPaths, type Confinement } from './args.ts'

/** Only a handle on the place, without a right to read it. Node has no name for it. */
export const O_PATH = 0o10000000

export const closeBound = (open: readonly number[]): void => open.forEach((fd) => closeSync(fd))

/**
 * Opens what will be bound, in the order of `boundPaths`. bwrap then binds these very folders: a name that is swapped for
 * a link later changes nothing. Throws when one isn't there, or was reached through a link. Close them after the start.
 */
export function openBound(c: Confinement): number[] {
  const open: number[] = []
  try {
    for (const path of boundPaths(c)) {
      const fd = openSync(path, O_PATH)
      open.push(fd)
      // The kernel's own word for where it is.
      if (readlinkSync(`/proc/self/fd/${fd}`) !== path)
        throw new Error(`${path} is reached through a link.`)
    }
    return open
  } catch (error) {
    closeBound(open)
    throw error
  }
}

/** The real files behind the shell and the Node that Score runs with, which are what a confinement takes. */
export const localPrograms = () => ({
  shell: realpathSync('/bin/sh'),
  node: realpathSync(process.execPath),
})
