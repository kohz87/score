// Writes core/src/test/resources/link-vectors.json: what the server's own code makes of made-up linkings, for the app to make the
// same. `node apps/android/door/make-vectors.mjs`. No private key goes in, and the secrets are made up here.
import { randomBytes, sign } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { canonical, linkNumber, phoneProof, scoreProof } from '../../server/src/phone/proofs.ts'
import { keyHash } from '../../server/src/phone/keys.ts'
import { newKey } from '../../server/test/phone/made-up-phone.ts'

const text = (bytes) => Buffer.from(bytes).toString('base64url')
const names = ['My phone', 'Télefon', '手机', '📱 one', 'x', 'n'.repeat(60), 'a "b" \\ c']

const linkings = Array.from({ length: 40 }, (_, n) => {
  const [score, phone, second] = [newKey(), newKey(), n % 4 === 3 ? null : newKey()]
  const [secret, nonce] = [randomBytes(32), randomBytes(32)]
  const name = names[n % names.length]
  const linking = { score: score.spki, phone: phone.spki, name, approval: second?.spki ?? Buffer.alloc(0) } // prettier-ignore
  const signed = canonical('score link approval key v1', [linking.score, linking.phone, name, linking.approval]) // prettier-ignore
  return {
    ...{ name, secret: text(secret), nonce: text(nonce) },
    ...{
      scoreKey: text(score.spki),
      scoreKeyHash: keyHash(score.spki),
      phoneKey: text(phone.spki),
    },
    approvalKey: text(linking.approval),
    approvalSignature: second && text(sign('sha256', signed, { key: second.privateKey, dsaEncoding: 'der' })), // prettier-ignore
    phoneProof: text(phoneProof(secret, linking)),
    scoreProof: text(scoreProof(secret, linking, nonce)),
    number: linkNumber(secret, linking, nonce),
  }
})
const canonicals = [
  [],
  [''],
  ['é', ''],
  ['', 'é'],
  ['a', 'bc'],
  ['ab', 'c'],
  ['x'.repeat(300)],
].map((fields) => ({ purpose: 'score', fields, hex: canonical('score', fields).toString('hex') }))
writeFileSync(
  join(import.meta.dirname, '../core/src/test/resources/link-vectors.json'),
  `${JSON.stringify({ canonicals, linkings }, null, 1)}\n`,
)
