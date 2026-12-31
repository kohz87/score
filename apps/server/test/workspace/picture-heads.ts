/** The heads of picture files with a size of choice, by their formats; no picture follows. */
const u16 = (n: number) => Buffer.from([n >> 8, n & 255])
const le = (n: number, bytes: number) => {
  const out = Buffer.alloc(bytes)
  out.writeUIntLE(n, 0, bytes)
  return out
}

export function pngOf(width: number, height: number): Buffer {
  const out = Buffer.from('89504e470d0a1a0a0000000d4948445200000000000000000802000000', 'hex').subarray(0, 24) // prettier-ignore
  out.writeUInt32BE(width, 16)
  out.writeUInt32BE(height, 20)
  return out
}

/** With a table of colours and an extension before its first frame. */
export const gifOf = (width: number, height: number, w = width, h = height): Buffer =>
  Buffer.concat([
    Buffer.from('GIF89a'),
    ...[le(width, 2), le(height, 2), Buffer.from([0x80, 0, 0]), Buffer.alloc(6)],
    Buffer.from([0x21, 0xf9, 4, 0, 0, 0, 0, 0, 0x2c, 0, 0, 0, 0]),
    ...[le(w, 2), le(h, 2)],
  ])

/** With a note and a table before the frame. */
export const jpegOf = (width: number, height: number): Buffer =>
  Buffer.concat([
    Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0xff, 0xc0, 0xff, 0xff, 0xc4, 0, 3, 1]),
    ...[Buffer.from([0xff, 0xc2, 0, 17, 8]), u16(height), u16(width)],
  ])

export function webpOf(kind: 'VP8X' | 'VP8L' | 'VP8 ', width: number, height: number): Buffer {
  const head = Buffer.concat([
    Buffer.from('RIFF'),
    le(100, 4),
    Buffer.from(`WEBP${kind}`),
    le(80, 4),
  ])
  if (kind === 'VP8X') return Buffer.concat([head, Buffer.alloc(4), le(width - 1, 3), le(height - 1, 3)]) // prettier-ignore
  if (kind === 'VP8 ') return Buffer.concat([head, Buffer.from([0, 0, 0, 0x9d, 1, 0x2a]), le(width, 2), le(height, 2)]) // prettier-ignore
  return Buffer.concat([head, Buffer.from([0x2f]), le(width - 1 + (height - 1) * 2 ** 14, 4)])
}
