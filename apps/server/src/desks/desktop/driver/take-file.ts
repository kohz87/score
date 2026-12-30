// Takes one file out of a tar archive, and nothing else. Whatever isn't a plain file or folder below the archive's one folder ends it:
// links, whole paths, "..", a name twice. The archive has been compared before; this is the second wall.

export class BadArchive extends Error {}
const bad = (what: string) => new BadArchive(`The archive ${what}`)
const BLOCK = 512
const ENTRIES_MAX = 100

const textOf = (bytes: Buffer): string => {
  const end = bytes.indexOf(0)
  return bytes.subarray(0, end < 0 ? bytes.length : end).toString('utf8')
}
function numberOf(bytes: Buffer): number {
  const text = textOf(bytes).trim()
  if (!/^[0-7]{1,11}$/.test(text)) throw bad('has a number that can’t be read')
  return Number.parseInt(text, 8)
}

function entryOf(head: Buffer): { name: string; size: number; isFile: boolean } {
  const sum = head.reduce((all, byte, at) => all + (at >= 148 && at < 156 ? 32 : byte), 0)
  if (numberOf(head.subarray(148, 156)) !== sum) throw bad('is damaged')
  const type = String.fromCharCode(head[156]!)
  if (!['0', '\0', '5'].includes(type)) throw bad('holds something else than files and folders')
  // Only the POSIX form has the first part of a long name here.
  const long = head.subarray(257, 263).toString('latin1') === 'ustar\0'
  const prefix = long ? textOf(head.subarray(345, 500)) : ''
  const name = [prefix, textOf(head.subarray(0, 100))].filter(Boolean).join('/')
  const parts = name.replace(/\/$/, '').split('/')
  if (parts.some((part) => ['', '.', '..'].includes(part)))
    throw bad('names a place outside itself')
  const size = numberOf(head.subarray(124, 136))
  if (type === '5' && size > 0) throw bad('has a folder with a content')
  return { name, size, isFile: type !== '5' }
}

export async function takeFile(
  pieces: AsyncIterable<Buffer>,
  wanted: { name: string; bytes: number },
  /** Of all that is unpacked. */
  maxBytes: number,
  save: (piece: Buffer) => Promise<void>,
): Promise<void> {
  const source = pieces[Symbol.asyncIterator]()
  let kept: Buffer = Buffer.alloc(0)
  let total = 0
  /** Up to `most` bytes of what comes next. */
  async function some(most: number): Promise<Buffer> {
    while (kept.length === 0) {
      const next = await source.next()
      if (next.done) throw bad('ends too early')
      kept = next.value
      total += kept.length
      if (total > maxBytes) throw bad('is too large')
    }
    const piece = kept.subarray(0, most)
    kept = kept.subarray(piece.length)
    return piece
  }
  async function pass(bytes: number, to?: (piece: Buffer) => Promise<void>): Promise<void> {
    for (let left = bytes; left > 0;) {
      const piece = await some(left)
      left -= piece.length
      await to?.(piece)
    }
  }

  const top = wanted.name.split('/')[0]!
  const seen = new Set<string>()
  try {
    for (;;) {
      const parts: Buffer[] = []
      await pass(BLOCK, (piece) => (parts.push(Buffer.from(piece)), Promise.resolve()))
      const head = Buffer.concat(parts)
      if (head.every((byte) => byte === 0)) break
      const { name, size, isFile } = entryOf(head)
      if (name.split('/')[0] !== top) throw bad('has more than its one folder')
      if (seen.has(name) || seen.size >= ENTRIES_MAX) throw bad('has a name twice, or too many')
      seen.add(name)
      const isIt = isFile && name === wanted.name
      if (isIt && size !== wanted.bytes) throw bad('has a file of another size')
      await pass(size, isIt ? save : undefined)
      await pass((BLOCK - (size % BLOCK)) % BLOCK)
    }
  } finally {
    await source.return?.()
  }
  if (!seen.has(wanted.name)) throw bad('doesn’t have the file')
}
