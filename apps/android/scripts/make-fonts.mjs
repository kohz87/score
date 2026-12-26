// Writes the app's fonts (res/font) from the web's own @fontsource packages: Android reads TrueType, not WOFF. A WOFF file is the
// same tables, each packed with zlib; nothing in them is changed. `node apps/android/scripts/make-fonts.mjs`
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { inflateSync } from 'node:zlib'

const from = join(import.meta.dirname, '../../web/node_modules/@fontsource')
const to = join(import.meta.dirname, '../app/src/main/res/font')
const fonts = [400, 500, 600, 700].map((weight) => [
  `inter/files/inter-latin-${weight}-normal.woff`,
  `inter_${weight}.ttf`,
])

function unpack(woff) {
  if (woff.readUInt32BE(0) !== 0x774f4646) throw new Error('Not a WOFF file')
  const count = woff.readUInt16BE(12)
  const power = Math.floor(Math.log2(count))
  const head = Buffer.alloc(12 + 16 * count)
  woff.copy(head, 0, 4, 8)
  head.writeUInt16BE(count, 4)
  head.writeUInt16BE(16 * 2 ** power, 6)
  head.writeUInt16BE(power, 8)
  head.writeUInt16BE(16 * count - 16 * 2 ** power, 10)
  const parts = [head]
  let at = head.length
  for (let n = 0; n < count; n++) {
    const entry = 44 + 20 * n
    const [offset, packed, size, sum] = [4, 8, 12, 16].map((more) =>
      woff.readUInt32BE(entry + more),
    )
    const bytes = woff.subarray(offset, offset + packed)
    const table = packed < size ? inflateSync(bytes) : bytes
    if (table.length !== size) throw new Error('A table has another size')
    const record = 12 + 16 * n
    woff.copy(head, record, entry, entry + 4)
    head.writeUInt32BE(sum, record + 4)
    head.writeUInt32BE(at, record + 8)
    head.writeUInt32BE(size, record + 12)
    const padded = Buffer.concat([table, Buffer.alloc((4 - (size % 4)) % 4)])
    parts.push(padded)
    at += padded.length
  }
  return Buffer.concat(parts)
}
mkdirSync(to, { recursive: true })
for (const [name, file] of fonts)
  writeFileSync(join(to, file), unpack(readFileSync(join(from, name))))
