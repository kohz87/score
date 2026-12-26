import { generateKeyPairSync, randomBytes, sign, type KeyObject } from 'node:crypto'
import { bits, integer, oid, sequence, setOf, tagged, time, utf8 } from '../../src/phone/der.ts'

// Certificates that cost whoever checks them as much as they can (decision 232, review of A0): each is signed by the next one, with a
// slow kind of key. All of them are made up, and nobody has to have made them honestly.

export const KINDS = {
  sect571r1: () => generateKeyPairSync('ec', { namedCurve: 'sect571r1' }),
  'P-521': () => generateKeyPairSync('ec', { namedCurve: 'P-521' }),
  brainpoolP512r1: () => generateKeyPairSync('ec', { namedCurve: 'brainpoolP512r1' }),
  // The largest exponent that OpenSSL takes makes checking slow, not only signing.
  'RSA 4096': () => generateKeyPairSync('rsa', { modulusLength: 4096, publicExponent: 0xffffffff }),
  'RSA 8192': () => generateKeyPairSync('rsa', { modulusLength: 8192 }),
}
export type Kind = keyof typeof KINDS
const made = new Map<Kind, ReturnType<(typeof KINDS)[Kind]>>()
/** Making a large one takes a while. */
const pairOf = (kind: Kind) => {
  const pair = made.get(kind) ?? KINDS[kind]()
  made.set(kind, pair)
  return pair
}

const pem = (der: Buffer) =>
  `-----BEGIN CERTIFICATE-----\n${der.toString('base64').replace(/.{1,64}/g, '$&\n')}-----END CERTIFICATE-----\n`
const name = (text: string) => sequence(setOf(sequence(oid('2.5.4.3'), utf8(text))))
const VALID = sequence(
  time(new Date('2020-01-01T00:00:00Z')),
  time(new Date('2040-01-01T00:00:00Z')),
)
const ECDSA = sequence(oid('1.2.840.10045.4.3.2'))
const RSA = sequence(oid('1.2.840.113549.1.1.11'), Buffer.from([5, 0]))

function certificate(
  subject: string,
  issuer: string,
  key: KeyObject,
  by: KeyObject,
  more = 0,
): Buffer {
  const how = by.asymmetricKeyType === 'rsa' ? RSA : ECDSA
  const body = sequence(
    tagged(0, integer(Buffer.from([2]))),
    integer(Buffer.from([1, ...randomBytes(2)])),
    ...[how, name(issuer), VALID, name(subject + 'x'.repeat(more))],
    key.export({ type: 'spki', format: 'der' }),
  )
  return sequence(body, how, bits(sign('sha256', body, by)))
}

/** `links` certificates above the client's own; the last one signs itself. */
export function hostileChain(kind: Kind, links: number) {
  const own = generateKeyPairSync('ec', { namedCurve: 'P-256' })
  const slow = pairOf(kind)
  const all = [certificate('0', '1', own.publicKey, slow.privateKey)]
  for (let n = 1; n <= links; n++)
    all.push(
      certificate(String(n), String(Math.min(n + 1, links)), slow.publicKey, slow.privateKey),
    )
  return {
    cert: all.map(pem).join(''),
    key: own.privateKey.export({ type: 'pkcs8', format: 'pem' }) as string,
    bytes: all.reduce((sum, one) => sum + one.length, 0),
  }
}
/** One certificate that signs itself, as Android's are, and about `size` bytes long. */
export function certificateOfSize(
  pair: { publicKey: KeyObject; privateKey: KeyObject },
  size: number,
) {
  const plain = certificate('a', 'a', pair.publicKey, pair.privateKey).length
  const der = certificate('a', 'a', pair.publicKey, pair.privateKey, Math.max(0, size - plain))
  return { cert: pem(der), bytes: der.length }
}
