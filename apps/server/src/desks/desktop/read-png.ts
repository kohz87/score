import { crc32, inflateSync } from 'node:zlib'
import { DesktopError, type Size } from './types.ts'

// PNG to points, for pictures of the driver only: 8 bits, RGB or RGBA, not interlaced, and of the size that is expected. Any other
// is refused. No more is unpacked than such a picture has.

export interface Points extends Size {
  channels: 3 | 4
  pixels: Buffer
}

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
const unreadable = () =>
  new DesktopError('unreadable', 'The picture of the desktop can’t be read. Look again.')

/** The bytes of its image data, checked. The signature, the head and the sums tell a picture that was cut or harmed. */
function parts(png: Buffer, size: Size): { channels: 3 | 4; data: Buffer[] } {
  if (!png.subarray(0, 8).equals(SIGNATURE)) throw unreadable()
  let channels: 3 | 4 | null = null
  const data: Buffer[] = []
  for (let at = 8; at + 12 <= png.length;) {
    const length = png.readUInt32BE(at)
    const end = at + 8 + length
    if (end + 4 > png.length) break
    if (crc32(png.subarray(at + 4, end)) !== png.readUInt32BE(end)) break
    const kind = png.toString('latin1', at + 4, at + 8)
    const body = png.subarray(at + 8, end)
    if ((kind === 'IHDR') !== (channels === null)) break
    if (kind === 'IHDR') {
      if (length !== 13 || body.readUInt32BE(0) !== size.width || body.readUInt32BE(4) !== size.height) break // prettier-ignore
      const [depth, colour, packing, filter, interlaced] = body.subarray(8)
      if (depth !== 8 || (colour !== 2 && colour !== 6) || packing || filter || interlaced) break
      channels = colour === 2 ? 3 : 4
    } else if (kind === 'IDAT') data.push(body)
    else if (kind === 'IEND') {
      if (channels === null || data.length === 0) break
      return { channels, data }
    }
    at = end + 4
  }
  throw unreadable()
}

/** Throws `DesktopError` when it isn't a whole picture of this size. */
export const checkPng = (png: Buffer, size: Size): void => void parts(png, size)

export function readPng(png: Buffer, size: Size): Points {
  const { channels, data } = parts(png, size)
  const stride = size.width * channels
  const wanted = (stride + 1) * size.height
  let raw: Buffer
  try {
    raw = inflateSync(Buffer.concat(data), { maxOutputLength: wanted })
  } catch {
    throw unreadable()
  }
  if (raw.length !== wanted) throw unreadable()
  const pixels = Buffer.allocUnsafe(stride * size.height)
  for (let y = 0; y < size.height; y += 1) {
    const from = y * (stride + 1)
    const to = y * stride
    const filter = raw[from]!
    if (filter > 4) throw unreadable()
    if (filter === 0) {
      raw.copy(pixels, to, from + 1, from + 1 + stride)
      continue
    }
    for (let x = 0; x < stride; x += 1) {
      const left = x < channels ? 0 : pixels[to + x - channels]!
      const above = y === 0 ? 0 : pixels[to - stride + x]!
      let add: number
      if (filter === 1) add = left
      else if (filter === 2) add = above
      else if (filter === 3) add = (left + above) >> 1
      else {
        const corner = x < channels || y === 0 ? 0 : pixels[to - stride + x - channels]!
        const [byLeft, byAbove, byCorner] = [Math.abs(above - corner), Math.abs(left - corner), Math.abs(left + above - 2 * corner)] // prettier-ignore
        add = byLeft <= byAbove && byLeft <= byCorner ? left : byAbove <= byCorner ? above : corner
      }
      pixels[to + x] = raw[from + 1 + x]! + add
    }
  }
  return { ...size, channels, pixels }
}
