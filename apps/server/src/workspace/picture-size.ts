/** How many pixels a picture has by the head of its file. A page unpacks four bytes for each, however small the file is. */
export interface PictureSize {
  width: number
  height: number
}
type Read = (bytes: Buffer) => [width: number, height: number] | null

const png: Read = (b) =>
  b.toString('latin1', 12, 16) === 'IHDR' ? [b.readUInt32BE(16), b.readUInt32BE(20)] : null

/** A browser takes the first frame when that is larger than what the head says. */
const gif: Read = (b) => {
  let [width, height] = [b.readUInt16LE(6), b.readUInt16LE(8)]
  const colours = (flags: number) => (flags & 0x80 ? 3 * 2 ** ((flags & 7) + 1) : 0)
  let at = 13 + colours(b.readUInt8(10))
  // Extensions: a sign, a kind, then blocks that each say how long they are, up to an empty one.
  while (b.readUInt8(at) === 0x21) {
    at += 2
    while (b.readUInt8(at) !== 0) at += 1 + b.readUInt8(at)
    at += 1
  }
  if (b.readUInt8(at) !== 0x2c) return null
  width = Math.max(width, b.readUInt16LE(at + 1) + b.readUInt16LE(at + 5))
  height = Math.max(height, b.readUInt16LE(at + 3) + b.readUInt16LE(at + 7))
  return [width, height]
}

const webp: Read = (b) => {
  const kind = b.toString('latin1', 12, 16)
  if (kind === 'VP8X') return [b.readUIntLE(24, 3) + 1, b.readUIntLE(27, 3) + 1]
  if (kind === 'VP8 ' && b.readUIntBE(23, 3) === 0x9d012a)
    return [b.readUInt16LE(26) & 0x3fff, b.readUInt16LE(28) & 0x3fff]
  if (kind !== 'VP8L' || b.readUInt8(20) !== 0x2f) return null
  const bits = b.readUInt32LE(21)
  return [(bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1]
}

const jpeg: Read = (b) => {
  let at = 2
  for (;;) {
    if (b.readUInt8(at) !== 0xff) return null
    while (b.readUInt8(at) === 0xff) at++
    const marker = b.readUInt8(at++)
    // The frame: C0 to CF, but for the tables C4 and CC and the unused C8.
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker))
      return [b.readUInt16BE(at + 5), b.readUInt16BE(at + 3)]
    // The picture itself, or its end, before any frame.
    if (marker === 0xda || marker === 0xd9 || marker === 0) return null
    if (marker !== 0x01 && !(marker >= 0xd0 && marker <= 0xd8)) at += b.readUInt16BE(at)
  }
}

const READERS: Readonly<Record<string, Read>> = {
  ...{ 'image/png': png, 'image/gif': gif, 'image/webp': webp, 'image/jpeg': jpeg },
}

/** Null when the head is broken or cut off. */
export function pictureSize(type: string, bytes: Buffer): PictureSize | null {
  try {
    const [width, height] = READERS[type]?.(bytes) ?? [0, 0]
    return width > 0 && height > 0 ? { width, height } : null
  } catch (error) {
    // It ends before its head does.
    if (error instanceof RangeError) return null
    throw error
  }
}
