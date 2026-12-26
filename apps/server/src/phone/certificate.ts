import { generateKeyPairSync, randomBytes, sign, type KeyObject } from 'node:crypto'
import { bits, integer, octets, oid, sequence, setOf, tagged, time, utf8, yes } from './der.ts'

// Score's own certificate for the door (decision 232). The phone pins the key in it, so nothing else in it means anything: it says
// neither Score nor whose it is, for anybody on the internet can read it by connecting.

const ECDSA_SHA256 = sequence(oid('1.2.840.10045.4.3.2'))
const NAME = sequence(setOf(sequence(oid('2.5.4.3'), utf8('local'))))
/** Fixed, so that it doesn't tell when it was made. The end is RFC 5280's word for "none". */
const VALID = sequence(
  time(new Date('2020-01-01T00:00:00Z')),
  time(new Date('9999-12-31T23:59:59Z')),
)

const extension = (id: string, critical: boolean, value: Buffer) =>
  sequence(oid(id), ...(critical ? [yes()] : []), octets(value))
const EXTENSIONS = tagged(
  3,
  sequence(
    // Not a certificate authority.
    extension('2.5.29.19', true, sequence()),
    // digitalSignature, and for servers.
    extension('2.5.29.15', true, bits(Buffer.from([0x80]), 7)),
    extension('2.5.29.37', false, sequence(oid('1.3.6.1.5.5.7.3.1'))),
  ),
)

const pem = (der: Buffer) =>
  `-----BEGIN CERTIFICATE-----\n${der.toString('base64').replace(/.{1,64}/g, '$&\n')}-----END CERTIFICATE-----\n`

export function certificateFor(publicKey: KeyObject, privateKey: KeyObject): string {
  const serial = randomBytes(16)
  // Above zero whatever comes, and always as long.
  serial[0] = (serial[0]! & 0x3f) | 0x40
  const body = sequence(
    tagged(0, integer(Buffer.from([2]))),
    integer(serial),
    ECDSA_SHA256,
    NAME,
    VALID,
    NAME,
    publicKey.export({ type: 'spki', format: 'der' }),
    EXTENSIONS,
  )
  return pem(sequence(body, ECDSA_SHA256, bits(sign('sha256', body, privateKey))))
}

/** A new EC P-256 key with its certificate. `key` is a secret: PKCS#8 as PEM. */
export function newIdentity(): { certificate: string; key: string } {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' })
  return {
    certificate: certificateFor(publicKey, privateKey),
    key: privateKey.export({ type: 'pkcs8', format: 'pem' }) as string,
  }
}
