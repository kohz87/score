import { execFileSync } from 'node:child_process'
import { createHash, createPrivateKey, generateKeyPairSync, X509Certificate } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import fc from 'fast-check'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { newIdentity } from '../../src/phone/certificate.ts'
import { integer, oid, octets } from '../../src/phone/der.ts'
import { keyHash, readSpki, spkiOf } from '../../src/phone/keys.ts'

let folder = ''
beforeAll(() => void (folder = mkdtempSync(join(tmpdir(), 'score-cert-'))))
afterAll(() => rmSync(folder, { recursive: true, force: true }))
const openssl = (...args: string[]) => execFileSync('openssl', args, { encoding: 'utf8' })
const fileWith = (name: string, bytes: string | Buffer) => {
  const path = join(folder, name)
  writeFileSync(path, bytes)
  return path
}

test('openssl reads the certificate, finds nothing wrong, and it names nobody', () => {
  const made = newIdentity()
  const path = fileWith('door.pem', made.certificate)
  const text = openssl('x509', '-in', path, '-noout', '-text')
  expect(text).toMatch(/Version: 3 \(0x2\)/)
  expect(text).toMatch(/Issuer: CN\s?=\s?local\n/)
  expect(text).toMatch(/Subject: CN\s?=\s?local\n/)
  expect(text).toMatch(/Not Before: Jan {2}1 00:00:00 2020 GMT/)
  expect(text).toMatch(/Not After : Dec 31 23:59:59 9999 GMT/)
  expect(text).toMatch(/NIST CURVE: P-256/)
  expect(text).toMatch(/CA:FALSE/)
  expect(text.match(/ecdsa-with-SHA256/g)).toHaveLength(2)
  expect(text).not.toMatch(/score/i)
  // Its own signature, by the strict rules.
  expect(openssl('verify', '-x509_strict', '-check_ss_sig', '-partial_chain', '-CAfile', path, path)).toMatch(/OK/) // prettier-ignore
  // Written in DER's one way: what openssl writes of it again is the same bytes.
  const again = execFileSync('openssl', ['x509', '-in', path, '-outform', 'DER'])
  expect(again.equals(new X509Certificate(made.certificate).raw)).toBe(true)
})

test('the fingerprint in the QR code is what openssl makes of the public key, and the key belongs to it', () => {
  const made = newIdentity()
  const path = fileWith('door.pem', made.certificate)
  const pem = fileWith('door.pub', openssl('x509', '-in', path, '-noout', '-pubkey'))
  const der = execFileSync('openssl', ['pkey', '-pubin', '-in', pem, '-outform', 'DER'])
  const certificate = new X509Certificate(made.certificate)
  expect(keyHash(spkiOf(certificate.publicKey)!)).toBe(createHash('sha256').update(der).digest('base64url')) // prettier-ignore
  expect(certificate.checkPrivateKey(createPrivateKey(made.key))).toBe(true)
})

test('a hundred certificates: each has a number of its own, above zero and of the same length', () => {
  const all = Array.from({ length: 100 }, () => new X509Certificate(newIdentity().certificate))
  expect(new Set(all.map(({ serialNumber }) => serialNumber)).size).toBe(100)
  expect(new Set(all.map(({ raw }) => raw.length).filter((n) => n < 335 || n > 350))).toEqual(new Set()) // prettier-ignore
  for (const { serialNumber } of all) expect(serialNumber).toMatch(/^[4-7][0-9A-F]{31}$/)
})

test('whole numbers, lengths and ids are written as openssl reads them', () => {
  const values = [0n, 1n, 127n, 128n, 255n, 256n, 2n ** 127n - 1n, 2n ** 127n, 2n ** 2048n]
  for (const value of values) {
    const hex = value.toString(16)
    const bytes = Buffer.from(hex.padStart(hex.length + (hex.length % 2), '0'), 'hex')
    const read = openssl('asn1parse', '-inform', 'DER', '-in', fileWith('n.der', integer(bytes)))
    expect(read.trim()).toMatch(new RegExp(`INTEGER\\s+:0*${hex}$`, 'i'))
  }
  for (const id of ['1.2.840.10045.4.3.2', '2.5.29.19', '1.3.6.1.4.1.99999.1'])
    expect(openssl('asn1parse', '-inform', 'DER', '-in', fileWith('o.der', oid(id)))).toMatch(/OBJECT/) // prettier-ignore
  for (const size of [0, 1, 127, 128, 255, 256, 65535, 65536]) {
    const read = openssl('asn1parse', '-inform', 'DER', '-in', fileWith('l.der', octets(Buffer.alloc(size)))) // prettier-ignore
    expect(read).toMatch(new RegExp(`l=\\s*${size} prim: OCTET STRING`))
  }
})
test('any whole number has one form: no zero too many, and never below zero', () => {
  fc.assert(
    fc.property(fc.uint8Array({ maxLength: 40 }), (bytes) => {
      const der = integer(bytes)
      const body = der.subarray(2)
      expect(der[1]).toBe(body.length)
      expect(body[0]! & 0x80).toBe(0)
      if (body.length > 1 && body[0] === 0) expect(body[1]! & 0x80).toBe(0x80)
      const value = (all: Uint8Array) => BigInt(`0x${Buffer.from(all).toString('hex') || '0'}`)
      expect(value(body)).toBe(value(bytes))
    }),
  )
})

test('only P-256 in its one spelling counts as a key', () => {
  const { publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' })
  const spki = spkiOf(publicKey)!
  expect(readSpki(spki)).not.toBeNull()
  const others = [
    generateKeyPairSync('ec', { namedCurve: 'P-384' }),
    generateKeyPairSync('ec', { namedCurve: 'secp256k1' }),
    generateKeyPairSync('ed25519'),
    generateKeyPairSync('rsa', { modulusLength: 2048 }),
  ]
  for (const other of others) {
    expect(spkiOf(other.publicKey)).toBeNull()
    expect(readSpki(other.publicKey.export({ type: 'spki', format: 'der' }))).toBeNull()
  }
  // The same point in OpenSSL's "hybrid" spelling, and one that isn't on the curve.
  const hybrid = Buffer.from(spki)
  hybrid[26] = 0x06 | (spki.at(-1)! & 1)
  expect(readSpki(hybrid)).toBeNull()
  expect(readSpki(Buffer.concat([spki.subarray(0, 27), Buffer.alloc(64, 7)]))).toBeNull()
  fc.assert(
    fc.property(fc.nat(90), fc.integer({ min: 1, max: 255 }), (at, change) => {
      const bytes = Buffer.from(spki)
      bytes[at]! ^= change
      const read = readSpki(bytes)
      // Another key is another key; what it can never be is this one.
      if (read) expect(keyHash(spkiOf(read)!)).not.toBe(keyHash(spki))
    }),
  )
})
