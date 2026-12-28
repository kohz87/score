import {
  closeSync,
  constants,
  fstatSync,
  openSync,
  readlinkSync,
  readSync,
  realpathSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join, sep } from 'node:path'
import type { LongWorkOutput } from '@score/contract'
import { lastOf, lastStates, plainWords } from './last-of.ts'

/** Read before the keys are taken out, so that a key whose name is just above what is kept is still known as one. */
const READ_BYTES = 64 * 1024

/** The folder of the user's own where Claude Code writes what its commands print: `…/<project>/<session>/tasks/<id>.output`. */
function programFolders(): string[] {
  const own = `claude-${process.getuid?.() ?? ''}`
  return [...new Set(['/tmp', tmpdir()])].flatMap((folder) => {
    try {
      return [join(realpathSync(folder), own)]
    } catch {
      return []
    }
  })
}

/**
 * The end of the file that the program named for this command. The program's word isn't enough: only an ordinary file of that name
 * with no other name, which really lies in the program's own folder, whatever links lead there.
 */
export function outputOf(file: string, commandId: string): LongWorkOutput | null {
  const name = `${commandId}.output`
  if (basename(file) !== name) return null
  let handle: number | null = null
  try {
    handle = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
    const { size, mode, nlink } = fstatSync(handle)
    if ((mode & constants.S_IFMT) !== constants.S_IFREG || nlink !== 1) return null
    // Of the file that is open now, not of a name that may lead elsewhere by now.
    const real = readlinkSync(`/proc/self/fd/${handle}`)
    if (basename(real) !== name || basename(dirname(real)) !== 'tasks') return null
    if (!programFolders().some((folder) => real.startsWith(folder + sep))) return null
    const from = Math.max(0, size - READ_BYTES)
    const bytes = Buffer.alloc(size - from)
    const read = readSync(handle, bytes, 0, bytes.length, from)
    const all = bytes.subarray(0, read).toString('utf8')
    return lastOf(plainWords(lastStates(from === 0 ? all : wholeLines(all))), from > 0)
  } catch {
    return null
  } finally {
    if (handle !== null) closeSync(handle)
  }
}

/**
 * Without the first line, which may have lost its beginning, and with it what says that a word in it is a key. When there is nothing
 * after it, it is one long line: its end is shown, which is far from that beginning.
 */
function wholeLines(text: string): string {
  const [end] = /\r\n|[\r\n]/.exec(text) ?? []
  const rest = end === undefined ? '' : text.slice(text.indexOf(end) + end.length)
  return rest.trim() === '' ? text : rest
}
