import {
  constants as C,
  closeSync,
  fstatSync,
  openSync,
  readdirSync,
  readFileSync,
  realpathSync,
  statSync,
} from 'node:fs'
import path from 'node:path'
import { tagsOfFrontmatter } from '@score/contract'
import { parseNote } from '../note.ts'
import { holdsKey } from './lines.ts'
import { nameInFolder } from './places.ts'
import type { MemoryFile } from './plan.ts'

// Reads an agent's folder as it is on the disk now. Without waiting, because a turn is planned inside a transaction; the files
// are the truth, so nothing is taken from the index.

/** What a note may have; a larger one isn't for a prompt. */
export const MEMORY_NOTE_BYTES = 256 * 1024
const MAX_FILES = 2000
const DEFAULT_WEIGHT = 3

const isMissing = (error: unknown) => (error as NodeJS.ErrnoException).code === 'ENOENT'

const weightOf = ({ weight }: Record<string, unknown>): number =>
  typeof weight === 'number' && Number.isInteger(weight) && weight >= 1 && weight <= 5
    ? weight
    : DEFAULT_WEIGHT

/** A plain file at exactly this place: a link, or a folder that became one, is not followed. */
function readPlain(abs: string): { raw: string | null; mtimeMs: number } {
  const fd = openSync(abs, C.O_RDONLY | C.O_NOFOLLOW)
  try {
    const stat = fstatSync(fd)
    if (!stat.isFile()) throw new Error('Not a plain file')
    if (process.platform === 'linux' && realpathSync(`/proc/self/fd/${fd}`) !== abs)
      throw new Error('The note moved while it was being read')
    const raw = stat.size > MEMORY_NOTE_BYTES ? null : readFileSync(fd, 'utf8')
    return { raw, mtimeMs: stat.mtimeMs }
  } finally {
    closeSync(fd)
  }
}

export function memoryFileOf(rel: string, raw: string, mtimeMs: number): MemoryFile {
  const { frontmatter, body } = parseNote(raw)
  const name = nameInFolder(rel)
  return {
    path: rel,
    name,
    reads: frontmatter['read'] === 'always' ? 'always' : 'needed',
    tags: tagsOfFrontmatter(frontmatter),
    body,
    mtimeMs,
    weight: weightOf(frontmatter),
    problem: holdsKey(`${name}\n${raw}`) ? 'key' : null,
  }
}

function fileAt(root: string, rel: string): MemoryFile[] {
  const failed = (problem: MemoryFile['problem'], mtimeMs = 0): MemoryFile[] => [
    { ...memoryFileOf(rel, '', mtimeMs), problem },
  ]
  try {
    const { raw, mtimeMs } = readPlain(path.join(root, rel))
    return raw === null ? failed('large', mtimeMs) : [memoryFileOf(rel, raw, mtimeMs)]
  } catch (error) {
    return isMissing(error) ? [] : failed('unreadable')
  }
}

/** Every note in `folder`; null when that can't be known, because Knowledge's folder isn't there or doesn't open. */
export function readMemoryFolder(root: string, folder: string): MemoryFile[] | null {
  try {
    if (!statSync(root).isDirectory()) return null
    // Knowledge without its memory at all: a disk that isn't mounted looks like this too, but then so does a new one.
    const found: string[] = []
    const visit = (rel: string): void => {
      for (const entry of readdirSync(path.join(root, rel), { withFileTypes: true })) {
        if (entry.name.startsWith('.') || found.length >= MAX_FILES) continue
        const child = `${rel}/${entry.name}`
        if (entry.isDirectory()) visit(child)
        else if (entry.isFile() && /\.md$/i.test(entry.name)) found.push(child)
      }
    }
    // Both could be links to a place outside of Knowledge.
    const abs = path.join(root, folder)
    try {
      if (realpathSync(abs) !== abs) return null
      visit(folder)
    } catch (error) {
      if (!isMissing(error)) return null
      return []
    }
    return found.sort().flatMap((rel) => fileAt(root, rel))
  } catch {
    return null
  }
}
