import { sign } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import { startBytes, startDigest } from '../../../src/phone/proofs.ts'
import { newKey } from '../../phone/made-up-phone.ts'

// Makes start.json, the worked example of a Start in docs/APP-API.md: node apps/server/test/fixtures/phone/make-start.ts. The private
// key isn’t kept.
const card: Parameters<typeof startDigest>[0] = {
  id: 'st_0b8f',
  key: 'T-6',
  title: 'Sum up the mails',
  agentId: 'builder',
  agentName: 'Builder',
  chatName: null,
  changedAt: '2026-12-26T10:00:00.000Z',
  kind: 'start',
  why: 'An agent read something from outside before giving this, so you are asked first.',
  at: '2026-12-27T08:00:00.000Z',
  late: null,
  rule: 'done',
  after: ['T-3'],
  folders: ['notes'],
  parts: [
    {
      kind: 'title',
      from: null,
      lead: 'This is task T-6. ',
      text: 'Sum up the mails',
      quoted: false,
      outside: true,
    },
    {
      kind: 'note',
      from: 'From T-3 · Reviewer · Read them',
      lead: '',
      text: 'Nine mails, in “Café”',
      quoted: true,
      outside: true,
    },
    {
      kind: 'comment',
      from: 'You wrote',
      lead: '',
      text: 'Only the unread ones',
      quoted: false,
      outside: false,
    },
  ],
}
const key = newKey()
const digest = startDigest(card)
const phoneId = '5b1f3b46-55de-4a53-8d0a-2f0f7c0f9a77'
const tasks = [
  { id: card.id, digest },
  { id: 'st_77aa', digest: 'ab'.repeat(32) },
]
const bytes = startBytes({ phoneId, now: false, tasks })
const signature = sign('sha256', bytes, { key: key.privateKey, dsaEncoding: 'der' }).toString(
  'base64url',
)
writeFileSync(
  new URL('start.json', import.meta.url),
  JSON.stringify(
    {
      card,
      digest,
      phoneId,
      now: false,
      tasks,
      startBytes: bytes.toString('hex'),
      approvalKey: key.spki.toString('base64url'),
      signature,
    },
    null,
    2,
  ) + '\n',
)
