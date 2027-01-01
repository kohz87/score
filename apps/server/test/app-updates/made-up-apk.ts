import { createHash, createPrivateKey, createPublicKey, sign, X509Certificate } from 'node:crypto'
import { newIdentity } from '../../src/phone/certificate.ts'

// An Android app's file as the real tools make it, small and made up, signed with a key that is thrown away. What is wrong with a file can be
// said at each place, so that a broken one is broken there and nowhere else.

const u16 = (n: number) => Buffer.from(Uint16Array.of(n).buffer)
const u32 = (n: number) => Buffer.from(Uint32Array.of(n).buffer)
const u64 = (n: number) => Buffer.from(BigUint64Array.of(BigInt(n)).buffer)
const piece = (...parts: Buffer[]) => {
  const all = Buffer.concat(parts)
  return Buffer.concat([u32(all.length), all])
}
const sha256 = (...parts: Buffer[]) => createHash('sha256').update(Buffer.concat(parts)).digest()

export interface Key {
  privateKey: ReturnType<typeof createPrivateKey>
  certificate: Buffer
  publicKey: Buffer
  /** As it is pinned. */
  print: string
}
export function newKey(): Key {
  const { certificate, key } = newIdentity()
  const { raw } = new X509Certificate(certificate)
  const publicKey = createPublicKey(key).export({ type: 'spki', format: 'der' })
  return { privateKey: createPrivateKey(key), certificate: raw, publicKey, print: sha256(raw).toString('hex') } // prettier-ignore
}

export const factsText = (over: object = {}) =>
  JSON.stringify({ app: 'app.score.companion', build: 21, version: '0.9.21', needs: 1, ...over })
export type Files = [name: string, text: string][]
export const files = (over: object = {}): Files => [
  ['classes.dex', 'made up, no program'],
  ['assets/score-app.json', factsText(over)],
]

export function zip(all: Files) {
  const entries: Buffer[] = []
  const list: Buffer[] = []
  let at = 0
  for (const [name, text] of all) {
    const bytes = Buffer.from(text)
    const sizes = [u32(0), u32(bytes.length), u32(bytes.length), u16(name.length), u16(0)]
    const head = [u16(20), u16(0), u16(0), u32(0)]
    const entry = Buffer.concat([u32(0x04034b50), ...head, ...sizes, Buffer.from(name), bytes])
    list.push(u32(0x02014b50), u16(20), ...head, ...sizes, Buffer.alloc(10), u32(at), Buffer.from(name)) // prettier-ignore
    entries.push(entry)
    at += entry.length
  }
  const names = Buffer.concat(list)
  const end = Buffer.concat([u32(0x06054b50), u32(0), u16(all.length), u16(all.length), u32(names.length), u32(at), u16(0)]) // prettier-ignore
  return { entries: Buffer.concat(entries), list: names, end }
}
export type Zip = ReturnType<typeof zip>

const chunked = (parts: Buffer[]) => {
  const chunks = parts.flatMap((part) =>
    Array.from({ length: Math.ceil(part.length / 1048576) }, (_, n) =>
      part.subarray(n * 1048576, (n + 1) * 1048576),
    ),
  )
  const digests = chunks.map((chunk) => sha256(Buffer.from([0xa5]), u32(chunk.length), chunk))
  return sha256(Buffer.from([0x5a]), u32(chunks.length), ...digests)
}

const V2 = 0x7109871a
/** `attributes`: what stands in the signed part after the certificate. */
export function signature(
  of: Zip,
  key: Key,
  { attributes = Buffer.alloc(0), algorithm = 0x0201 } = {},
): [number, Buffer] {
  // prettier-ignore
  const way = (value: Buffer) => piece(piece(u32(algorithm), piece(value)))
  const signed = Buffer.concat([
    way(chunked([of.entries, of.list, of.end])),
    piece(piece(key.certificate)),
    piece(attributes),
  ])
  const signer = [piece(signed), way(sign('sha256', signed, key.privateKey)), piece(key.publicKey)]
  return [V2, piece(piece(...signer))]
}
/** "There is a v3 signature too", as the real tools write it into v2. */
export const ALSO_V3 = piece(u32(0xbeeff00d), u32(3))

export function withBlock({ entries, list, end }: Zip, pairs: [number, Buffer][]): Buffer {
  const body = pairs.map(([id, value]) => Buffer.concat([u64(value.length + 4), u32(id), value]))
  const size = body.reduce((sum, { length }) => sum + length, 24)
  const moved = Buffer.from(end)
  moved.writeUInt32LE(entries.length + size + 8, 16)
  return Buffer.concat([entries, u64(size), ...body, u64(size), Buffer.from('APK Sig Block 42'), list, moved]) // prettier-ignore
}
/** A good one. */
export function madeUpApk(key: Key, over: object = {}): Buffer {
  const of = zip(files(over))
  return withBlock(of, [signature(of, key)])
}
