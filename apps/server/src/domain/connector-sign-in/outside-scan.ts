import { lstatSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

// Which files of a folder changed since a moment (decision 230). By `ctime`, which no program can set back: writing, moving and
// changing the rights of a file all move it on. Never follows a link.

/** The clock of the file system runs a little behind. */
const BEHIND_MS = 20
/** Beyond this many files the folder counts as a whole: looking through it would hold everything else up. */
export const MOST_FILES = 30_000
const MOST_ROWS = 200
/** Rewritten by commands that only look (`git status`). */
const NOISE: ReadonlySet<string> = new Set(['.git/index', '.git/index.lock'])

export interface Found {
  path: string
  /** Which file it is, also after it was moved: its inode and when it was made. */
  mark: string
  changed: number
}

/** Null: it isn't there. */
export function fileAt(folder: string, path: string): Found | null {
  try {
    const { ino, birthtimeMs, ctimeMs } = lstatSync(join(folder, path))
    return { path, mark: `${ino}:${birthtimeMs}`, changed: ctimeMs }
  } catch {
    return null
  }
}

/** Every file below the folder; a directory that can't be read stands for itself. Null: too many. */
export function filesOf(folder: string, most = MOST_FILES): Found[] | null {
  const found: Found[] = []
  const put = (path: string) => {
    const file = NOISE.has(path) ? null : fileAt(folder, path)
    if (file) found.push(file)
  }
  const dirs = ['']
  let seen = 0
  for (let dir = dirs.pop(); dir !== undefined; dir = dirs.pop()) {
    let entries
    try {
      entries = readdirSync(join(folder, dir), { withFileTypes: true })
    } catch {
      put(dir)
      continue
    }
    if ((seen += entries.length) > most) return null
    for (const entry of entries) {
      const path = dir === '' ? entry.name : `${dir}/${entry.name}`
      if (entry.isDirectory()) dirs.push(path)
      else put(path)
    }
  }
  return found
}

export const changedSince = (file: Found, at: string): boolean =>
  file.changed >= Date.parse(at) - BEHIND_MS

/** The files that changed, or the directories they are in when there are very many; '' for all of it. */
export function changedFiles(folder: string, at: string, most = MOST_FILES): Found[] {
  const all = filesOf(folder, most)
  const whole = () => [fileAt(folder, '')].flatMap((one) => (one ? [one] : []))
  if (all === null) return whole()
  const changed = all.filter((file) => changedSince(file, at))
  if (changed.length <= MOST_ROWS) return changed
  const tops = [...new Set(changed.map(({ path }) => path.split('/')[0]!))]
  return tops.length > MOST_ROWS ? whole() : tops.flatMap((path) => fileAt(folder, path) ?? [])
}
