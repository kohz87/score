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
const bytes = approvalBytes({ phoneId, approvalId: card.id, digest })
// The yes for the rest of the job, to the same card.
const covers = 'Every command that runs “git” and nothing else that asks, in this job (on this computer, network on, folder /work/app)' // prettier-ignore
const jobBytes = approvalBytes({ phoneId, approvalId: card.id, digest, covers })
const listCard = {
  ...card,
  id: '8a1d2c0f-6f0b-4b0e-8f63-2a4b9d0c5e17',
  title: 'Move 2 conversations to the trash in Gmail',
  command: '',
  lines: ['Asked in #launch'],
  list: {
    ...{ asks: 'server' as const, server: 'Gmail', tool: 'trash_thread' },
    calls: [
      {
        ...{ n: 1, open: true, shown: '{"threadId":"t1"}', said: 'Move “Receipt é” to the trash?' },
        names: [{ what: 'Receipt é', who: 'shop@example.com', when: '24 Dec' }],
        args: [{ name: 'threadId', value: 't1' }],
      },
      {
        ...{ n: 2, open: false, shown: '{"threadId":"t2"}', said: null },
        names: [{ what: 'Offer', who: null, when: null }],
        args: [{ name: 'threadId', value: 't2' }],
      },
    ],
    yes: { question: 'Your answer', answer: 'Allow once', sends: 'choice: ALLOW_ONCE' },
  },
}
const listDigest = cardDigest(listCard)
const ticked = [1]
const callsBytes = approvalBytes({ phoneId, approvalId: listCard.id, digest: listDigest, ticked })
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
      ...{ covers, jobBytes: jobBytes.toString('hex') },
      ...{ listCard, listDigest, ticked, callsBytes: callsBytes.toString('hex') },
      approvalSignature: text(sign('sha256', bytes, second.privateKey)),
      approvalKeySignature: text(sign('sha256', keyBytes, second.privateKey)),
    },
    null,
    2,
  )}\n`,
)
