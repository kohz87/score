import { inflateRawSync } from 'node:zlib'
import { Bytes, unclear } from './bytes.ts'

// How an Android app lies in its file: entries, the signing block, the list of entries, and the end. Written after
// https://source.android.com/docs/security/features/apksigning/v2. Anything that another reader could take otherwise is refused.

const END_SIZE = 22
const MAGIC = 'APK Sig Block 42'
/** Zeros that make the block's length even. */
const PADDING = 0x42726577

export interface ApkParts {
  /** What the signature is over: all but the signing block. */
  entries: Buffer
  list: Buffer
  /** The end as it was before there was a signing block: it then named the place where that block is. */
  end: Buffer
  /** What lies in the signing block, by its number. */
  signing: Map<number, Buffer>
}

export function apkParts(apk: Buffer): ApkParts {
  const endAt = apk.length - END_SIZE
  if (endAt < 0) unclear('Too short')
  const last = new Bytes(apk.subarray(endAt))
  // The very last bytes, so there is no comment, in which another end could stand.
  if (last.u32() !== 0x06054b50 || apk.readUInt16LE(apk.length - 2) !== 0) unclear('No end')
  if (last.u32() !== 0) unclear('Several disks')
  const [here, all, size, listAt] = [last.u16(), last.u16(), last.u32(), last.u32()]
  if (here !== all || listAt + size !== endAt) unclear('The list isn’t at the end')
  const list = apk.subarray(listAt, endAt)
  if (entriesOf(list).length !== all) unclear('Another number of entries')
  const blockAt = signingBlockAt(apk, listAt)
  const end = Buffer.from(apk.subarray(endAt))
  end.writeUInt32LE(blockAt, 16)
  const signing = pairsOf(apk.subarray(blockAt + 8, listAt - 24))
  return { entries: apk.subarray(0, blockAt), list, end, signing }
}

function signingBlockAt(apk: Buffer, listAt: number): number {
  if (listAt < 32) unclear('No signing block')
  const foot = new Bytes(apk.subarray(listAt - 24, listAt))
  const size = foot.u64()
  if (foot.take(16).toString('latin1') !== MAGIC) unclear('No signing block')
  const at = listAt - size - 8
  if (size < 24 || at < 0) unclear('A signing block of no such length')
  if (new Bytes(apk.subarray(at)).u64() !== size) unclear('Two lengths of the signing block')
  return at
}

function pairsOf(block: Buffer): Map<number, Buffer> {
  const pairs = new Map<number, Buffer>()
  const rest = new Bytes(block)
  while (rest.left > 0) {
    const pair = new Bytes(rest.take(rest.u64()))
    const id = pair.u32()
    const value = pair.take(pair.left)
    if (pairs.has(id)) unclear('Twice in the signing block')
    pairs.set(id, value)
  }
  if (pairs.get(PADDING)?.some((byte) => byte !== 0)) unclear('Something in the padding')
  pairs.delete(PADDING)
  return pairs
}

interface Entry {
  name: string
  method: number
  packed: number
  size: number
  at: number
}
function entriesOf(list: Buffer): Entry[] {
  const all: Entry[] = []
  const rest = new Bytes(list)
  while (rest.left > 0) {
    if (rest.u32() !== 0x02014b50) unclear('No entry')
    rest.take(6)
    const method = rest.u16()
    rest.take(8)
    const [packed, size] = [rest.u32(), rest.u32()]
    const [name, extra, comment] = [rest.u16(), rest.u16(), rest.u16()]
    rest.take(8)
    const at = rest.u32()
    all.push({ name: rest.take(name).toString('latin1'), method, packed, size, at })
    rest.take(extra + comment)
  }
  return all
}

/** One small file out of it. There must be exactly one of that name, and both places that describe it must agree. */
export function entryOf({ entries, list }: ApkParts, name: string, most: number): Buffer {
  const found = entriesOf(list).filter((entry) => entry.name === name)
  const [entry] = found
  if (!entry || found.length > 1) return unclear('Not exactly one such file')
  const { method, packed, size, at } = entry
  if (at > entries.length || size > most || packed > most)
    unclear('It lies nowhere, or is too large')
  const local = new Bytes(entries.subarray(at))
  if (local.u32() !== 0x04034b50) unclear('No entry')
  local.take(4)
  if (local.u16() !== method) unclear('Packed in two ways')
  local.take(16)
  const [nameSize, extra] = [local.u16(), local.u16()]
  if (local.take(nameSize).toString('latin1') !== name) unclear('Two names')
  local.take(extra)
  const bytes = local.take(packed)
  if (method !== 0 && method !== 8) unclear('Packed in an unknown way')
  const file = method === 0 ? bytes : inflated(bytes, most)
  return file.length === size ? file : unclear('Of another size')
}
function inflated(bytes: Buffer, most: number): Buffer {
  try {
    return inflateRawSync(bytes, { maxOutputLength: most })
  } catch {
    return unclear('It can’t be unpacked')
  }
}
