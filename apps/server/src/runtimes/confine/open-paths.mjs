import { closeSync, openSync, readlinkSync } from 'node:fs'

// Plain JavaScript: the supervisor of a coding run opens these paths in a process of its own, right before the start.

/** Only a handle on the place, without a right to read it. Node has no name for it. */
const O_PATH = 0o10000000

export const closePaths = (open) => open.forEach((fd) => closeSync(fd))

/** A handle on each path, in this order. Throws, with nothing left open, when one isn't there or lies behind a link. */
export function openPaths(paths) {
  const open = []
  try {
    for (const path of paths) {
      const fd = openSync(path, O_PATH)
      open.push(fd)
      // The kernel's own word for where it is.
      if (readlinkSync(`/proc/self/fd/${fd}`) !== path)
        throw new Error(`${path} is reached through a link.`)
    }
    return open
  } catch (error) {
    closePaths(open)
    throw error
  }
}

/** Opens the paths, starts something that takes them over, and closes them here again. */
export function withOpen(paths, start) {
  const open = openPaths(paths)
  try {
    return start(open)
  } finally {
    closePaths(open)
  }
}
