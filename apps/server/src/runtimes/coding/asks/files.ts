import { createHash } from 'node:crypto'
import {
  closeSync,
  constants,
  fstatSync,
  openSync,
  readFileSync,
  realpathSync,
  statSync,
} from 'node:fs'
import { dirname, join } from 'node:path'

// What judging a question reads from the disk (RT.CC-11): where a path leads, and whether a script is still the same.

/** Where a path leads through links, also when its last parts aren't there yet. */
export function realOf(path: string): string {
  let above = path
  const below: string[] = []
  for (;;)
    try {
      return join(realpathSync(above), ...below)
    } catch {
      const parent = dirname(above)
      if (parent === above) return path
      below.unshift(above.slice(parent.length).replace(/^\//, ''))
      above = parent
    }
}

/** The folder itself, or the one a file lies in. */
export function folderOf(path: string): string {
  try {
    return statSync(path).isDirectory() ? path : dirname(path)
  } catch {
    return dirname(path)
  }
}

/** Read twice for each question, while nothing else runs in Score. */
const MAX_BYTES = 1024 * 1024

/** The digest of an ordinary file; null for anything else, and for one that is too big. */
export function contentOf(path: string): string | null {
  let file: number | undefined
  try {
    // A pipe with nobody at its other end would hold this for ever.
    file = openSync(path, constants.O_RDONLY | constants.O_NONBLOCK)
    const stat = fstatSync(file)
    if (!stat.isFile() || stat.size > MAX_BYTES) return null
    return createHash('sha256').update(readFileSync(file)).digest('hex')
  } catch {
    return null
  } finally {
    if (file !== undefined) closeSync(file)
  }
}
