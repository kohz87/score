import fs from 'node:fs'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { HttpError } from '../../errors.ts'
import { redactBounded } from '../../redact.ts'
import type { MemoryItem } from '@score/contract'

// Built-in memory is two plain files in <profile>/memories/; entries are separated by a "§" line. They are
// opened read-only through a descriptor (no symlinks, size-capped). Hermes offers no CLI verb or gateway call to
// add or remove one entry, so Score does not write them (the port answers 501).
const MAX_BYTES = 256 * 1024
export const MEMORY_FILES = [
  { name: 'MEMORY.md', prefix: 'm', source: 'Agent notes', about: 'work' },
  { name: 'USER.md', prefix: 'u', source: 'About you', about: 'person' },
] as const

/** A file's bytes; null when there is none. Throws for a link, a file over `maxBytes` and one that can't be read. */
export function readRegularFile(
  path: string,
  maxBytes = MAX_BYTES,
): { bytes: Buffer; mtime: Date } | null {
  let stat: fs.Stats
  try {
    stat = fs.lstatSync(path)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw error
  }
  if (!stat.isFile()) throw new HttpError(409, 'conflict', 'It is a link or no regular file.')
  if (stat.size > maxBytes)
    throw new HttpError(413, 'payload_too_large', `It is larger than ${maxBytes / 1024} KB.`)
  const fd = fs.openSync(path, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW)
  try {
    const buffer = Buffer.alloc(stat.size + 1)
    const length = fs.readSync(fd, buffer, 0, buffer.length, 0)
    if (length > stat.size) throw new HttpError(409, 'conflict', 'It changed while it was read.')
    return { bytes: buffer.subarray(0, length), mtime: stat.mtime }
  } finally {
    fs.closeSync(fd)
  }
}

export const memoryEntries = (text: string): string[] =>
  text
    .split(/\r?\n§\r?\n/)
    .map((entry) => entry.trim())
    .filter(Boolean)

function readFile(path: string): { text: string; mtime: Date } | null {
  try {
    const file = readRegularFile(path)
    return file && { text: file.bytes.toString('utf8'), mtime: file.mtime }
  } catch {
    return null
  }
}

/** All memory entries, reversed so the latest entry leads. */
export function readMemory(home: string): MemoryItem[] {
  const dir = join(home, 'memories')
  const items: MemoryItem[] = []
  for (const file of MEMORY_FILES) {
    const content = readFile(join(dir, file.name))
    if (!content) continue
    const at = content.mtime.toISOString()
    const seen = new Set<string>()
    for (const entry of memoryEntries(content.text)) {
      const id = `${file.prefix}-${createHash('sha1').update(entry).digest('hex').slice(0, 12)}`
      if (seen.has(id)) continue
      seen.add(id)
      items.push({ id, text: redactBounded(entry, 2000), source: file.source, at })
    }
  }
  return items.reverse()
}
