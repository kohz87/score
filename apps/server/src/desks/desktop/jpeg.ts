import type { Points } from './read-png.ts'

// Points to a JPEG, written here because Score has no library for it and the driver gives pictures of the whole desktop only as PNG.
// Baseline JPEG (ITU T.81) with every point's colour kept, so small letters stay sharp, and one pair of code tables for all.

const LIGHT = [
  16, 11, 10, 16, 24, 40, 51, 61, 12, 12, 14, 19, 26, 58, 60, 55, 14, 13, 16, 24, 40, 57, 69, 56,
  14, 17, 22, 29, 51, 87, 80, 62, 18, 22, 37, 56, 68, 109, 103, 77, 24, 35, 55, 64, 81, 104, 113,
  92, 49, 64, 78, 87, 103, 121, 120, 101, 72, 92, 95, 98, 112, 100, 103, 99,
]
const COLOUR = [
  17,
  18,
  24,
  47,
  99,
  99,
  99,
  99,
  18,
  21,
  26,
  66,
  99,
  99,
  99,
  99,
  24,
  26,
  56,
  99,
  99,
  99,
  99,
  99,
  47,
  66,
  99,
  99,
  99,
  99,
  99,
  99,
  ...new Array<number>(32).fill(99),
]
const ZIGZAG = [
  0, 1, 8, 16, 9, 2, 3, 10, 17, 24, 32, 25, 18, 11, 4, 5, 12, 19, 26, 33, 40, 48, 41, 34, 27, 20,
  13, 6, 7, 14, 21, 28, 35, 42, 49, 56, 57, 50, 43, 36, 29, 22, 15, 23, 30, 37, 44, 51, 58, 59, 52,
  45, 38, 31, 39, 46, 53, 60, 61, 54, 47, 55, 62, 63,
]
// The standard's own code tables for light: how many codes of each length, and what they stand for.
const DC = {
  counts: [0, 1, 5, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0],
  values: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
}
const AC = {
  counts: [0, 2, 1, 3, 3, 2, 4, 3, 5, 5, 4, 4, 0, 0, 1, 0x7d],
  values: [
    ...Buffer.from(
      '0102030004110512213141061351610722711432' +
        '8191a1082342b1c11552d1f02433627282090a161718191a25262728292a3435363738393a' +
        '434445464748494a535455565758595a636465666768696a737475767778797a' +
        '838485868788898a92939495969798999aa2a3a4a5a6a7a8a9aab2b3b4b5b6b7b8b9ba' +
        'c2c3c4c5c6c7c8c9cad2d3d4d5d6d7d8d9dae1e2e3e4e5e6e7e8e9eaf1f2f3f4f5f6f7f8f9fa',
      'hex',
    ),
  ],
}

/** By value: the code and its length in bits. */
function codes({ counts, values }: typeof DC) {
  const table = { code: new Uint16Array(256), bits: new Uint8Array(256) }
  let code = 0
  let n = 0
  for (const [index, count] of counts.entries()) {
    for (let k = 0; k < count; k += 1) {
      table.code[values[n]!] = code++
      table.bits[values[n++]!] = index + 1
    }
    code <<= 1
  }
  return table
}
const DC_CODES = codes(DC)
const AC_CODES = codes(AC)

/** How much larger the quick transform below makes each wave than the standard's. */
const SCALE = Array.from({ length: 8 }, (_, n) =>
  n === 0 ? 1 : Math.cos((n * Math.PI) / 16) * Math.SQRT2,
)
/** Its constants: of Arai, Agui and Nakajima. */
const C4 = Math.cos(Math.PI / 4)
const C6 = Math.cos((3 * Math.PI) / 8)
const LOW = Math.cos(Math.PI / 8) - C6
const HIGH = Math.cos(Math.PI / 8) + C6

/** Eight values, `step` apart, to their waves in place. Plain steps: this runs a million times for one picture. */
function waves(v: Float32Array, at: number, step: number): void {
  const last = at + 7 * step
  const s0 = v[at]! + v[last]!
  const d0 = v[at]! - v[last]!
  const s1 = v[at + step]! + v[last - step]!
  const d1 = v[at + step]! - v[last - step]!
  const s2 = v[at + 2 * step]! + v[last - 2 * step]!
  const d2 = v[at + 2 * step]! - v[last - 2 * step]!
  const s3 = v[at + 3 * step]! + v[last - 3 * step]!
  const d3 = v[at + 3 * step]! - v[last - 3 * step]!
  const outer = s0 + s3
  const inner = s1 + s2
  v[at] = outer + inner
  v[at + 4 * step] = outer - inner
  const turned = (s1 - s2 + s0 - s3) * C4
  v[at + 2 * step] = s0 - s3 + turned
  v[at + 6 * step] = s0 - s3 - turned
  const low = d3 + d2
  const high = d1 + d0
  const mixed = (low - high) * C6
  const fromLow = LOW * low + mixed
  const fromHigh = HIGH * high + mixed
  const middle = (d2 + d1) * C4
  const near = d0 + middle
  const far = d0 - middle
  v[at + 5 * step] = far + fromLow
  v[at + 3 * step] = far - fromLow
  v[at + step] = near + fromHigh
  v[at + 7 * step] = near - fromHigh
}

/** `quality` from 1 to 100. */
export function encodeJpeg({ width, height, channels, pixels }: Points, quality: number): Buffer {
  const scale = quality < 50 ? 5000 / quality : 200 - quality * 2
  const quants = [LIGHT, COLOUR].map((table) =>
    table.map((value) => Math.max(1, Math.min(255, Math.floor((value * scale + 50) / 100)))),
  )
  const factors = quants.map((table) =>
    Float32Array.from(table, (value, n) => 1 / (value * SCALE[n >> 3]! * SCALE[n & 7]! * 8)),
  )

  // At most: 64 values of 26 bits for each of three blocks, and every byte followed by a zero.
  const blocks = Math.ceil(width / 8) * Math.ceil(height / 8)
  let out = Buffer.allocUnsafe(Math.min(blocks * 3 * 64 * 7, 1 << 20) + 1024)
  let length = 0
  let held = 0
  let heldBits = 0
  const bits = (value: number, count: number) => {
    held = (held << count) | value
    heldBits += count
    while (heldBits >= 8) {
      heldBits -= 8
      const byte = (held >> heldBits) & 0xff
      out[length++] = byte
      if (byte === 0xff) out[length++] = 0
    }
    held &= (1 << heldBits) - 1
  }
  /** A number as its size, coded, and its bits. */
  const number = (table: typeof DC_CODES, run: number, value: number) => {
    const size = 32 - Math.clz32(Math.abs(value))
    const symbol = (run << 4) | size
    bits(table.code[symbol]!, table.bits[symbol]!)
    if (size > 0) bits(value < 0 ? value + (1 << size) - 1 : value, size)
  }
  const part = (kind: number, body: readonly number[]) => {
    const size = body.length + 2
    for (const byte of [0xff, kind, size >> 8, size & 0xff, ...body]) out[length++] = byte
  }

  out[length++] = 0xff
  out[length++] = 0xd8
  part(0xe0, [0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0])
  part(
    0xdb,
    quants.flatMap((table, n) => [n, ...ZIGZAG.map((at) => table[at]!)]),
  )
  part(0xc0, [
    ...[8, height >> 8, height & 0xff, width >> 8, width & 0xff, 3],
    ...[1, 0x11, 0, 2, 0x11, 1, 3, 0x11, 1],
  ])
  part(0xc4, [0, ...DC.counts, ...DC.values, 0x10, ...AC.counts, ...AC.values])
  part(0xda, [3, 1, 0, 2, 0, 3, 0, 0, 63, 0])

  const block = [new Float32Array(64), new Float32Array(64), new Float32Array(64)]
  const last = [0, 0, 0]
  const waved = new Int16Array(64)
  for (let top = 0; top < height; top += 8)
    for (let left = 0; left < width; left += 8) {
      if (out.length - length < 3 * 64 * 7) {
        const wider = Buffer.allocUnsafe(out.length * 2)
        out.copy(wider, 0, 0, length)
        out = wider
      }
      const [light, blue, red] = block as [Float32Array, Float32Array, Float32Array]
      for (let n = 0; n < 64; n += 1) {
        // Past the edge the last point goes on.
        const y = Math.min(top + (n >> 3), height - 1)
        const x = Math.min(left + (n & 7), width - 1)
        const at = (y * width + x) * channels
        const r = pixels[at]!
        const g = pixels[at + 1]!
        const b = pixels[at + 2]!
        light[n] = 0.299 * r + 0.587 * g + 0.114 * b - 128
        blue[n] = -0.168736 * r - 0.331264 * g + 0.5 * b
        red[n] = 0.5 * r - 0.418688 * g - 0.081312 * b
      }
      for (let which = 0; which < 3; which += 1) {
        const values = block[which]!
        for (let n = 0; n < 8; n += 1) waves(values, n * 8, 1)
        for (let n = 0; n < 8; n += 1) waves(values, n, 8)
        const factor = factors[which === 0 ? 0 : 1]!
        for (let n = 0; n < 64; n += 1)
          waved[n] = Math.round(values[ZIGZAG[n]!]! * factor[ZIGZAG[n]!]!)
        number(DC_CODES, 0, waved[0]! - last[which]!)
        last[which] = waved[0]!
        let run = 0
        for (let n = 1; n < 64; n += 1) {
          if (waved[n] === 0) {
            run += 1
            continue
          }
          for (; run > 15; run -= 16) bits(AC_CODES.code[0xf0]!, AC_CODES.bits[0xf0]!)
          number(AC_CODES, run, waved[n]!)
          run = 0
        }
        if (run > 0) bits(AC_CODES.code[0]!, AC_CODES.bits[0]!)
      }
    }
  // The last byte is filled with ones.
  if (heldBits > 0) bits((1 << (8 - heldBits)) - 1, 8 - heldBits)
  out[length++] = 0xff
  out[length++] = 0xd9
  return out.subarray(0, length)
}
