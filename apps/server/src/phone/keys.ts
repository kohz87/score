import { createHash, createPublicKey, type KeyObject } from 'node:crypto'

// Public keys as the door knows them (decision 232): EC P-256, as the DER of their SubjectPublicKeyInfo. That form has 91 bytes and
// one spelling, so a key can be compared as bytes and named by its hash.

export const SPKI_BYTES = 91
/** Everything before the point: EC, P-256, and that both of its numbers follow. OpenSSL also reads, and keeps, other ways to write one. */
const HEAD = Buffer.from('3059301306072a8648ce3d020106082a8648ce3d03010703420004', 'hex')

/** SHA-256 in base64url: the fingerprint in the QR code, and the name of a phone's key. */
export const keyHash = (spki: Uint8Array): string =>
  createHash('sha256').update(spki).digest('base64url')

/** The DER of a P-256 key, or null for any other key: `HEAD` names the kind and the curve. */
export function spkiOf(key: KeyObject): Buffer | null {
  if (key.type !== 'public') return null
  const spki = key.export({ type: 'spki', format: 'der' })
  return spki.length === SPKI_BYTES && spki.subarray(0, HEAD.length).equals(HEAD) ? spki : null
}

/** The key in these bytes. Null unless they are the one spelling of a P-256 key. */
export function readSpki(bytes: Buffer): KeyObject | null {
  if (bytes.length !== SPKI_BYTES) return null
  try {
    const key = createPublicKey({ key: bytes, type: 'spki', format: 'der' })
    return spkiOf(key)?.equals(bytes) ? key : null
  } catch {
    return null
  }
}
