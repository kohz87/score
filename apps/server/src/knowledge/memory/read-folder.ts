import {
  constants as C,
  closeSync,
  fstatSync,
  lstatSync,
  openSync,
  readdirSync,
  readFileSync,
  realpathSync,
  statSync,
} from 'node:fs'
import path from 'node:path'
import { tagsOfFrontmatter } from '@score/contract'
import { secretsRevision } from '../../redact.ts'
import { parseNote } from '../note.ts'
import { holdsKey } from './lines.ts'
import { isOldList } from './old-folder.ts'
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

/**
 * What was read of a file, while the file and the keys that Score knows are the same: every turn asks for the whole folder.
 */
const seen = new Map<string, { mark: string; files: MemoryFile[] }>()
const MAX_SEEN = 5000
/** A file that changed only just now could change again without another mark. */
const SETTLED_MS = 1000

function markOf(abs: string): string | null {
  const stat = lstatSync(abs, { bigint: true, throwIfNoEntry: false })
  if (!stat?.isFile() || Date.now() - Number(stat.ctimeMs) < SETTLED_MS) return null
  return [secretsRevision(), stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].join(' ')
}

function fileAt(root: string, rel: string): MemoryFile[] {
  const abs = path.join(root, rel)
  const mark = markOf(abs)
  const known = seen.get(abs)
  if (mark !== null && known?.mark === mark) return known.files
  const files = readFileAt(root, rel)
  if (seen.size >= MAX_SEEN) seen.clear()
  if (mark !== null && markOf(abs) === mark) seen.set(abs, { mark, files })
  else seen.delete(abs)
  return files
}

function readFileAt(root: string, rel: string): MemoryFile[] {
  const failed = (problem: MemoryFile['problem'], mtimeMs = 0): MemoryFile[] => [
    { ...memoryFileOf(rel, '', mtimeMs), problem },
  ]
  try {
    const { raw, mtimeMs } = readPlain(path.join(root, rel))
    if (raw === null) return failed('large', mtimeMs)
    return isOldList(rel, raw) ? [] : [memoryFileOf(rel, raw, mtimeMs)]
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
