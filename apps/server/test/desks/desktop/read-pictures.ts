import { crc32, deflateSync } from 'node:zlib'

// The other side of jpeg.ts and read-png.ts, for their tests: slow and plain, and nothing taken from those two.

const ZIGZAG: number[] = []
for (let sum = 0; sum < 15; sum += 1)
  for (let n = 0; n <= sum; n += 1) {
    const [row, column] = sum % 2 === 0 ? [sum - n, n] : [n, sum - n]
    if (row < 8 && column < 8) ZIGZAG.push(row * 8 + column)
  }
/** By place, then by wave. */
const WAVE = Array.from({ length: 64 }, (_, n) => {
  const [x, u] = [n >> 3, n & 7]
  return (u === 0 ? Math.SQRT1_2 : 1) * Math.cos(((2 * x + 1) * u * Math.PI) / 16) * 0.5
})
const eight = [0, 1, 2, 3, 4, 5, 6, 7]

/** The bits of the stream, and what they say. */
function bitReader(bytes: Buffer) {
  const stream: number[] = []
  for (let at = 0; at < bytes.length; at += 1) {
    stream.push(bytes[at]!)
    if (bytes[at] === 0xff && bytes[++at] !== 0) throw new Error('a mark in the stream')
  }
  let bit = 0
  const next = () => {
    if (bit >= stream.length * 8) throw new Error('too short')
    const value = (stream[bit >> 3]! >> (7 - (bit & 7))) & 1
    bit += 1
    return value
  }
  return {
    symbol(table: Map<string, number>) {
      for (let code = ''; code.length < 17;) {
        code += next()
        const found = table.get(code)
        if (found !== undefined) return found
      }
      throw new Error('no such code')
    },
    signed(size: number) {
      let value = 0
      for (let n = 0; n < size; n += 1) value = value * 2 + next()
      return size > 0 && value < 2 ** (size - 1) ? value - 2 ** size + 1 : value
    },
    left: () => stream.length * 8 - bit,
  }
}

/** Three parts, each in every point, one pass. Throws at whatever else. */
export function readJpeg(bytes: Buffer) {
  const quant = new Map<number, number[]>()
  const codes = new Map<number, Map<string, number>>()
  let [width, height, at] = [0, 0, 2]
  let parts: { quant: number; dc: number; ac: number; last: number }[] = []
  if (bytes.readUInt16BE(0) !== 0xffd8 || bytes.readUInt16BE(bytes.length - 2) !== 0xffd9)
    throw new Error('no JPEG')
  for (let kind = 0; kind !== 0xffda;) {
    kind = bytes.readUInt16BE(at)
    const length = bytes.readUInt16BE(at + 2)
    const body = bytes.subarray(at + 4, at + 2 + length)
    at += 2 + length
    if (kind === 0xffdb)
      for (let n = 0; n < body.length; n += 65)
        quant.set(body[n]!, [...body.subarray(n + 1, n + 65)])
    else if (kind === 0xffc0) {
      height = body.readUInt16BE(1)
      width = body.readUInt16BE(3)
      if (body[0] !== 8 || body[5] !== 3) throw new Error('another kind')
      parts = [0, 1, 2].map((n) => {
        if (body[7 + n * 3] !== 0x11) throw new Error('fewer points')
        return { quant: body[8 + n * 3]!, dc: 0, ac: 0, last: 0 }
      })
    } else if (kind === 0xffc4) {
      for (let n = 0; n < body.length;) {
        const table = new Map<string, number>()
        let [code, value] = [0, n + 17]
        for (let bits = 1; bits <= 16; bits += 1, code <<= 1)
          for (let k = 0; k < body[n + bits]!; k += 1, code += 1)
            table.set(code.toString(2).padStart(bits, '0'), body[value++]!)
        codes.set(body[n]!, table)
        n = value
      }
    } else if (kind === 0xffda) {
      for (const [n, part] of parts.entries())
        Object.assign(part, { dc: body[2 + n * 2]! >> 4, ac: 16 + (body[2 + n * 2]! & 15) })
    } else if (kind !== 0xffe0) throw new Error('unknown part ' + kind.toString(16))
  }
  const bits = bitReader(bytes.subarray(at, -2))
  const pixels = Buffer.alloc(width * height * 3)
  const clamp = (value: number) => Math.max(0, Math.min(255, Math.round(value)))
  for (let top = 0; top < height; top += 8)
    for (let left = 0; left < width; left += 8) {
      const blocks = parts.map((part) => {
        const table = quant.get(part.quant)!
        const values = new Array<number>(64).fill(0)
        part.last += bits.signed(bits.symbol(codes.get(part.dc)!))
        values[0] = part.last * table[0]!
        for (let n = 1; n < 64; n += 1) {
          const run = bits.symbol(codes.get(part.ac)!)
          if (run === 0) break
          n += run >> 4
          if ((run & 15) === 0) continue
          if (n > 63) throw new Error('too long a run')
          values[ZIGZAG[n]!] = bits.signed(run & 15) * table[n]!
        }
        const sum = (of: (n: number) => number) => eight.reduce((all, n) => all + of(n), 0)
        const rows = values.map((_, n) => sum((u) => values[(n & 56) + u]! * WAVE[(n & 7) * 8 + u]!)) // prettier-ignore
        return rows.map((_, n) => sum((v) => rows[v * 8 + (n & 7)]! * WAVE[(n >> 3) * 8 + v]!))
      })
      for (let n = 0; n < 64; n += 1) {
        const [x, y] = [left + (n & 7), top + (n >> 3)]
        if (x >= width || y >= height) continue
        const [light, blue, red] = [blocks[0]![n]! + 128, blocks[1]![n]!, blocks[2]![n]!]
        const green = light - 0.344136 * blue - 0.714136 * red
        const rgb = [light + 1.402 * red, green, light + 1.772 * blue].map(clamp)
        pixels.set(rgb, (y * width + x) * 3)
      }
    }
  if (bits.left() >= 8) throw new Error('something is left')
  return { width, height, pixels }
}

/** A PNG whose lines use these filters in turn. */
export function filteredPng(
  { width, height }: { width: number; height: number },
  channels: number,
  pixels: Buffer,
  filters: number[],
): Buffer {
  const stride = width * channels
  const at = (y: number, x: number) => (y < 0 || x < 0 ? 0 : pixels[y * stride + x]!)
  const lines = Array.from({ length: height }, (_, y) => {
    const filter = filters[y % filters.length]!
    const line = Array.from({ length: stride }, (_none, x) => {
      const [a, b, c] = [at(y, x - channels), at(y - 1, x), at(y - 1, x - channels)]
      const p = a + b - c
      const [pa, pb, pc] = [Math.abs(p - a), Math.abs(p - b), Math.abs(p - c)]
      const paeth = pa <= pb && pa <= pc ? a : pb <= pc ? b : c
      return (at(y, x) - [0, a, b, (a + b) >> 1, paeth][filter]!) & 0xff
    })
    return Buffer.from([filter, ...line])
  })
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data])
    const [length, crc] = [Buffer.alloc(4), Buffer.alloc(4)]
    length.writeUInt32BE(data.length)
    crc.writeUInt32BE(crc32(body))
    return Buffer.concat([length, body, crc])
  }
  const head = Buffer.alloc(13)
  head.writeUInt32BE(width, 0)
  head.writeUInt32BE(height, 4)
  head.set([8, channels === 4 ? 6 : 2], 8)
  const data = deflateSync(Buffer.concat(lines))
  const half = data.length >> 1
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', head),
    // Two pieces, as others write it.
    ...[data.subarray(0, half), data.subarray(half)].map((piece) => chunk('IDAT', piece)),
    chunk('IEND', Buffer.alloc(0)),
  ])
}
