import fc from 'fast-check'
import { randomBytes } from 'node:crypto'
import { crc32, deflateSync } from 'node:zlib'
import { expect, test } from 'vitest'
import { encodeJpeg } from '../../../src/desks/desktop/jpeg.ts'
import { pictureOf } from '../../../src/desks/desktop/picture.ts'
import { readPng } from '../../../src/desks/desktop/read-png.ts'
import { DesktopError, SCREEN } from '../../../src/desks/desktop/types.ts'
import { encodePng } from '../../../src/desks/view/png.ts'
import { filteredPng, readJpeg } from './read-pictures.ts'

const side = fc.integer({ min: 1, max: 40 })
const sizes = fc.record({ width: side, height: side })
const channelsOf = fc.constantFrom(3 as const, 4 as const)

test('LD-4: a PNG is read as it was written, with every filter', () => {
  const filters = fc.array(fc.nat(4), { minLength: 1 })
  fc.assert(
    fc.property(sizes, channelsOf, filters, (size, channels, lines) => {
      const pixels = randomBytes(size.width * size.height * channels)
      const read = readPng(filteredPng(size, channels, pixels, lines), size)
      expect(read.channels).toBe(channels)
      expect(Buffer.compare(read.pixels, pixels)).toBe(0)
    }),
  )
})

test('LD-4: whatever bytes come, reading a PNG gives a picture of the asked size or a DesktopError', () => {
  const size = { width: 16, height: 16 }
  const good = encodePng(16, 16, randomBytes(16 * 16 * 4))
  const harmed = fc
    .array(fc.tuple(fc.nat(good.length - 1), fc.nat(255)), { minLength: 1, maxLength: 4 })
    .map((changes) => {
      const bytes = Buffer.from(good)
      for (const [at, value] of changes) bytes[at] = value
      return bytes
    })
  const cut = fc.nat(good.length).map((length) => good.subarray(0, length))
  const any = fc.uint8Array({ maxLength: 200 }).map((some) => Buffer.from(some))
  fc.assert(
    fc.property(fc.oneof(harmed, cut, any), (bytes) => {
      try {
        expect(readPng(bytes, size).pixels.length).toBe(16 * 16 * 3)
      } catch (error) {
        expect(error).toBeInstanceOf(DesktopError)
      }
    }),
    { numRuns: 500 },
  )
})

test('NEW DT-18, LD-4: a small PNG whose sums are right and whose picture is none is refused, however little is wrong', () => {
  const { width, height } = SCREEN
  const plain = encodePng(width, height, new Uint8Array(width * height * 4).fill(200))
  expect(pictureOf(plain)).toMatchObject({ type: 'image/png', bytes: plain })
  const whole = Buffer.alloc((width * 3 + 1) * height)
  const chunk = (kind: string, body: Buffer) => {
    const named = Buffer.concat([Buffer.from(kind, 'latin1'), body])
    const [length, sum] = [Buffer.alloc(4), Buffer.alloc(4)]
    length.writeUInt32BE(body.length)
    sum.writeUInt32BE(crc32(named))
    return Buffer.concat([length, named, sum])
  }
  const head = Buffer.alloc(13)
  head.writeUInt32BE(width, 0)
  head.writeUInt32BE(height, 4)
  head.set([8, 2], 8)
  const png = (data: Buffer) =>
    Buffer.concat([plain.subarray(0, 8), chunk('IHDR', head), chunk('IDAT', data), chunk('IEND', Buffer.alloc(0))]) // prettier-ignore
  expect(pictureOf(png(deflateSync(whole))).type).toBe('image/png')
  const filter = Buffer.from(whole)
  filter[(width * 3 + 1) * (height - 1)] = 9
  for (const data of [
    ...[Buffer.from('not packed at all'), Buffer.alloc(0), deflateSync(Buffer.from('words'))],
    ...[deflateSync(whole.subarray(1)), deflateSync(Buffer.concat([whole, Buffer.of(0)]))],
    ...[deflateSync(whole).subarray(0, -5), deflateSync(filter)],
  ])
    expect(() => pictureOf(png(data))).toThrow(DesktopError)
})

test('LD-4: a JPEG shows what was given, at any size', () => {
  const colour = fc.tuple(fc.nat(255), fc.nat(255), fc.nat(255))
  fc.assert(
    fc.property(sizes, channelsOf, colour, ({ width, height }, channels, [a, b, c]) => {
      const pixels = Buffer.alloc(width * height * channels)
      for (let n = 0; n < width * height; n += 1) {
        const [x, y] = [n % width, Math.floor(n / width)]
        pixels.set([Math.min(255, a / 2 + x * 2), Math.min(255, b / 2 + y * 2), c], n * channels)
      }
      const read = readJpeg(encodeJpeg({ width, height, channels, pixels }, 90))
      expect([read.width, read.height]).toEqual([width, height])
      let wrong = 0
      for (let n = 0; n < width * height; n += 1)
        for (const part of [0, 1, 2])
          wrong = Math.max(wrong, Math.abs(read.pixels[n * 3 + part]! - pixels[n * channels + part]!)) // prettier-ignore
      expect(wrong).toBeLessThan(26)
    }),
    { numRuns: 200 },
  )
})

test('LD-4: noise, and black beside white, can be read again at every quality', () => {
  const quality = fc.integer({ min: 1, max: 100 })
  fc.assert(
    fc.property(sizes, quality, fc.boolean(), ({ width, height }, wanted, hard) => {
      const pixels = Buffer.from(randomBytes(width * height * 3).map((value) => (hard ? (value & 1) * 255 : value))) // prettier-ignore
      const read = readJpeg(encodeJpeg({ width, height, channels: 3, pixels }, wanted))
      expect(read.pixels.length).toBe(width * height * 3)
      if (wanted < 95) return
      let sum = 0
      for (const [n, value] of pixels.entries()) sum += Math.abs(read.pixels[n]! - value)
      expect(sum / pixels.length).toBeLessThan(12)
    }),
    { numRuns: 200 },
  )
})
