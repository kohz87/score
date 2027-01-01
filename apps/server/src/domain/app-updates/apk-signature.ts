import { createHash, createPublicKey, verify, X509Certificate, type KeyObject } from 'node:crypto'
import type { ApkParts } from './apk-file.ts'
import { Bytes, unclear } from './bytes.ts'

// Who signed an Android app: signature scheme v2 (https://source.android.com/docs/security/features/apksigning/v2). Much narrower than
// Android's own check, as Score needs only what its own release script makes: that scheme alone, one signer, one certificate, one EC P-256 key,
// SHA-256. What isn't known here is refused and never skipped.

const V2 = 0x7109871a
const ECDSA_SHA256 = 0x0201
const CHUNK = 1024 * 1024

/** SHA-256 (hex) of the one certificate that signed the whole file. Throws `Unclear` for everything else. */
export function signerOf(parts: ApkParts): string {
  const block = parts.signing.get(V2)
  if (!block || parts.signing.size > 1) return unclear('Not this signature alone')
  const outer = new Bytes(block)
  const signer = new Bytes(outer.only())
  outer.end()
  const signed = signer.piece()
  const signature = theOne(signer.only())
  const publicKey = signer.piece()
  signer.end()
  const key = publicKeyOf(publicKey)
  if (!verify('sha256', signed, { key, dsaEncoding: 'der' }, signature))
    unclear('Not its signature')

  const inner = new Bytes(signed)
  if (!theOne(inner.only()).equals(digestOf(parts))) unclear('Not what was signed')
  const der = inner.only()
  // What else could be signed, such as "there is a v3 signature too". Google's own tool writes one more empty list after it.
  if (inner.piece().length > 0 || (inner.left > 0 && inner.piece().length > 0))
    unclear('Something unknown is signed')
  inner.end()
  if (!certificateKey(der).equals(publicKey)) unclear('The certificate is another’s')
  return createHash('sha256').update(der).digest('hex')
}

/** The digest or the signature of the one way that is known here. */
function theOne(piece: Buffer): Buffer {
  const pair = new Bytes(piece)
  if (pair.u32() !== ECDSA_SHA256) unclear('Signed in an unknown way')
  const value = pair.piece()
  pair.end()
  return value
}

function publicKeyOf(der: Buffer): KeyObject {
  const key = readable(() => createPublicKey({ key: der, format: 'der', type: 'spki' }))
  if (key.asymmetricKeyType !== 'ec' || key.asymmetricKeyDetails?.namedCurve !== 'prime256v1')
    unclear('Another kind of key')
  return key
}
function certificateKey(der: Buffer): Buffer {
  const certificate = readable(() => new X509Certificate(der))
  if (!certificate.raw.equals(der)) unclear('Something after the certificate')
  return certificate.publicKey.export({ type: 'spki', format: 'der' })
}
function readable<T>(read: () => T): T {
  try {
    return read()
  } catch {
    return unclear('It can’t be read')
  }
}

function digestOf({ entries, list, end }: ApkParts): Buffer {
  const chunks: Buffer[] = []
  for (const part of [entries, list, end])
    for (let at = 0; at < part.length; at += CHUNK) {
      const chunk = part.subarray(at, at + CHUNK)
      chunks.push(createHash('sha256').update(headed(0xa5, chunk.length)).update(chunk).digest())
    }
  return createHash('sha256')
    .update(headed(0x5a, chunks.length))
    .update(Buffer.concat(chunks))
    .digest()
}
function headed(mark: number, count: number): Buffer {
  const head = Buffer.alloc(5, mark)
  head.writeUInt32LE(count, 1)
  return head
}
