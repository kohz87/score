// Writes proofs.json, the worked examples of docs/APP-API.md. Only for a change of what is signed, which needs a new version of the app.
import { sign } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  approvalBytes,
  canonical,
  cardDigest,
  linkNumber,
  phoneProof,
  scoreProof,
} from '../../../src/phone/proofs.ts'
import { newKey } from '../../phone/made-up-phone.ts'

const text = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64url')
const secret = Buffer.from(Array.from({ length: 32 }, (_, n) => n))
const nonce = Buffer.from(Array.from({ length: 32 }, (_, n) => 255 - n))
const [score, phone, second] = [newKey(), newKey(), newKey()]
const linking = { score: score.spki, phone: phone.spki, name: 'My phone', approval: second.spki }
const card = {
  id: '3f0c1c52-7a35-4c9e-9a51-0d3a5a0d7f11',
  at: '2026-12-25T18:40:00.000Z',
  until: '2026-12-25T19:10:00.000Z',
  chatId: '0b8c7c0e-2f0e-4a55-8a0a-5a0a6d1f2c33',
  agentId: 'builder',
  agentName: 'Builder',
  title: 'Run a command on this computer',
  command: 'git push origin release',
  lines: ['Asked in #launch', 'It sends something to another computer.', 'On this computer · network on · /work/app'],
} // prettier-ignore
const digest = cardDigest(card)
const phoneId = '5b1f3b46-55de-4a53-8d0a-2f0f7c0f9a77'
const bytes = approvalBytes(phoneId, card.id, digest)
const keyBytes = canonical('score link approval key v1', [linking.score, linking.phone, linking.name, linking.approval]) // prettier-ignore
writeFileSync(
  join(import.meta.dirname, 'proofs.json'),
  `${JSON.stringify(
    {
      ...{ secret: text(secret), nonce: text(nonce), name: linking.name },
      ...{ scoreKey: text(score.spki), phoneKey: text(phone.spki) },
      approvalKey: text(second.spki),
      canonical: canonical('score', ['é', '']).toString('hex'),
      phoneProof: text(phoneProof(secret, linking)),
      scoreProof: text(scoreProof(secret, linking, nonce)),
      number: linkNumber(secret, linking, nonce),
      ...{ card, digest, phoneId, approvalBytes: bytes.toString('hex') },
      approvalSignature: text(sign('sha256', bytes, second.privateKey)),
      approvalKeySignature: text(sign('sha256', keyBytes, second.privateKey)),
    },
    null,
    2,
  )}\n`,
)
