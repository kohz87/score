import { redactKeys } from '../../redact-keys.ts'
import { isBlockedName } from '../../workspace/policy.ts'

// Whether commits that are about to leave this computer hold a key (RT.U4-5). Pure. It says where, never what. The shapes are
// those of Score's redaction and the names those Score never opens; a key of another shape isn't found, and the page says so.

/** Of all new texts together; and of one, for a single text is searched in one go. */
export const SEARCH_MAX_BYTES = 50 * 1024 * 1024
export const SEARCH_ONE_MAX_BYTES = 8 * 1024 * 1024

const BEGIN = /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY/

// A private key goes over many lines, of which none is one by itself.
const hasKey = (text: string): boolean => BEGIN.test(text) || redactKeys(text) !== text

function lineEnds(text: string): number {
  let count = 0
  for (let at = text.indexOf('\n'); at >= 0; at = text.indexOf('\n', at + 1)) count += 1
  return count
}

/** The numbers of the lines, from 1; the first `most` of them. */
export function linesWithKeys(text: string, most = Infinity): number[] {
  const clean = redactKeys(text)
  if (clean === text) return []
  const found: number[] = []
  // By halves: a text can have millions of lines, and to look at each by itself would hold everything else up.
  const search = (part: string, first: number): void => {
    if (found.length >= most || !hasKey(part)) return
    const middle = part.length >> 1
    const after = part.indexOf('\n', middle)
    const end = after >= 0 ? after : part.lastIndexOf('\n', middle)
    if (end < 0) return void found.push(first)
    const before = part.slice(0, end)
    search(before, first)
    search(part.slice(end + 1), first + lineEnds(before) + 1)
  }
  search(text, 1)
  if (found.length > 0) return found
  let same = 0
  while (text[same] === clean[same]) same += 1
  return [text.slice(0, same).split('\n').length]
}

/** Null instead of a number: it is there, but this isn't a text with lines. */
export function keysInFile(bytes: Buffer, most = Infinity): (number | null)[] {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return linesWithKeys(bytes.toString('utf16le'), most)
  const lines = linesWithKeys(bytes.toString('utf8'), most)
  // As Git tells it: a NUL among the first 8,000 bytes.
  return lines.length > 0 && bytes.subarray(0, 8000).includes(0) ? [null] : lines
}

/** Whether anything in it has the shape of a key: the same rule, for one file that Score would keep a copy of. */
export const mayHoldKey = (bytes: Buffer): boolean =>
  hasKey(bytes.toString('utf8')) || (bytes.includes(0) && hasKey(bytes.toString('utf16le')))

export const isSecretPath = (path: string): boolean => path.split('/').some(isBlockedName)

/** What stands in the place of a file that Git LFS keeps elsewhere. */
export const isLargeFilePointer = (bytes: Buffer): boolean =>
  bytes.length <= 1024 &&
  bytes.toString('latin1', 0, 42).startsWith('version https://git-lfs.github.com/spec/')
