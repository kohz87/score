import {
  closeSync,
  constants,
  openSync,
  readdirSync,
  readlinkSync,
  renameSync,
  unlinkSync,
  type Dirent,
} from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { SET_ASIDE } from './names.ts'

// Changes in a folder that a program in the box can change at the same moment (decision 266). A name in it may have become a link by
// now, so everything goes by an open handle on the folder itself.

/** Calls `act` with a way to the folder that stays the same whatever its name leads to. Null: it isn't that folder any more. */
export function inFolder<T>(folder: string, act: (way: string) => T): T | null {
  let handle: number
  try {
    handle = openSync(folder, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW)
  } catch {
    return null
  }
  try {
    const way = `/proc/self/fd/${handle}`
    return readlinkSync(way) === folder ? act(way) : null
  } finally {
    closeSync(handle)
  }
}

const isGone = (error: unknown) => (error as NodeJS.ErrnoException).code === 'ENOENT'

/** Gives it another name, under which no program looks for it. Nothing that was made is lost. Returns the name; null: it is gone. */
export const setAside = (path: string): string | null =>
  inFolder(dirname(path), (way) => {
    const name = basename(path)
    const taken = new Set(readdirSync(way))
    if (!taken.has(name)) return null
    let to = name + SET_ASIDE
    for (let n = 2; taken.has(to); n += 1) to = `${name}${SET_ASIDE}-${n}`
    renameSync(join(way, name), join(way, to))
    return join(dirname(path), to)
  })

/** Every link in a folder and below it. */
export const linksIn = (folder: string): string[] =>
  readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const path = join(folder, entry.name)
    return entry.isDirectory() ? linksIn(path) : entry.isSymbolicLink() ? [path] : []
  })

/**
 * Takes away what is neither a file nor a folder. Git makes no links in its own folder, and follows those that are there: it would
 * write its index through one into any file of the person. `stays`: links that were there before.
 */
export function withoutLinks(folder: string, stays: (path: string) => boolean): string[] {
  const taken: string[] = []
  inFolder(folder, (way) => {
    let entries: Dirent[]
    try {
      entries = readdirSync(way, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      const path = join(folder, entry.name)
      if (entry.isDirectory()) taken.push(...withoutLinks(path, stays))
      else if (!entry.isFile() && !stays(path))
        try {
          unlinkSync(join(way, entry.name))
          taken.push(path)
        } catch (error) {
          if (!isGone(error)) throw error
        }
    }
  })
  return taken
}
