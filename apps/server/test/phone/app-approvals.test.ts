import { AppChatsSchema, AppWaitingSchema, type AppApproval } from '@score/contract'
import { randomUUID, sign } from 'node:crypto'
import { afterEach, expect, test } from 'vitest'
import { commandOnPhone } from '../../src/app-phone-commands.ts'
import { approvalCard } from '../../src/phone/api/card.ts'
import { approvalBytes, cardDigest } from '../../src/phone/proofs.ts'
import { callsOnPhone, showsAll } from '../../src/telegram/approval-text.ts'
import { rowsOf, say, until, type Joined } from '../score/join-helpers.ts'
import { addWorker } from '../score/tools-join-helpers.ts'
import { linkPhone, withDoor } from './door-helpers.ts'
import { MadeUpPhone, newKey } from './made-up-phone.ts'

const phones: MadeUpPhone[] = []
afterEach(() => phones.splice(0).forEach((phone) => phone.leave()))

const deliveries = (score: Joined) => rowsOf(score, 'SELECT choice FROM approval_deliveries')
async function asked() {
  const { score } = await withDoor()
  const phone = await linkPhone(score)
  phones.push(phone)
  const { chat, id } = await addWorker(score)
  await say(score, chat, 'Tidy up [fake:dangerous]')
  await until(() => rowsOf(score, "SELECT 1 FROM approvals WHERE status = 'pending'").length > 0)
  const cardNow = async () => {
    const { items } = AppWaitingSchema.parse(await phone.good('GET', '/waiting'))
    return items.find((one): one is AppApproval => one.kind === 'approval' && one.agentId === id)!
  }
  return { score, phone, cardNow, card: await cardNow() }
}

test('the card shows the whole call, and the fingerprint approves exactly that, once', async () => {
  const { score, phone, card } = await asked()
  expect(card).toMatchObject({ command: 'rm -rf build', onlyInScore: null })
  expect(card.title).toMatch(/^Run a command/)
  expect(card.lines.length).toBeGreaterThan(1)
  // The phone makes the digest from what stands on its screen, and gets the same one.
  expect(cardDigest(card)).toBe(card.digest)
  const path = `/waiting/approvals/${card.id}`
  const answer = await phone.ask('POST', path, phone.approve(card))
  expect([answer.status, answer.json.state]).toEqual([202, 'approved'])
  expect(deliveries(score)).toEqual([{ choice: 'once' }])
  expect((await phone.ask('POST', path, phone.approve(card))).status).toBe(409)
  expect((await phone.ask('POST', path, { choice: 'refuse' })).status).toBe(409)
  expect(deliveries(score)).toEqual([{ choice: 'once' }])
})

test('nothing but that signature approves', async () => {
  const { score, phone, card } = await asked()
  const other = new MadeUpPhone('Other')
  other.id = phone.id
  const stranger = newKey()
  const { digest } = card
  const signedBy = (key: typeof stranger, id = phone.id, of = card.id) =>
    sign('sha256', approvalBytes({ phoneId: id, approvalId: of, digest }), key.privateKey).toString(
      'base64url',
    )
  const path = `/waiting/approvals/${card.id}`
  const bad: [number, object][] = [
    [400, { choice: 'approve' }],
    [400, { choice: 'approve', digest }],
    [400, { choice: 'approve', digest, signature: '' }],
    [400, { choice: 'always', digest, signature: signedBy(phone.approval) }],
    [400, { choice: 'approve', digest, signature: signedBy(phone.approval), note: 'x' }],
    [403, { choice: 'approve', digest, signature: 'A'.repeat(96) }],
    [403, { choice: 'approve', digest, signature: signedBy(stranger) }],
    // The key of the connection needs no finger, so it counts for nothing here.
    [403, { choice: 'approve', digest, signature: signedBy(phone.tls) }],
    [403, { choice: 'approve', digest, signature: signedBy(phone.approval, 'another phone') }],
    [403, { choice: 'approve', digest, signature: signedBy(phone.approval, phone.id, 'another') }],
    [409, phone.approve({ ...card, command: 'rm -rf dist' })],
    [409, phone.approve({ ...card, lines: card.lines.slice(1) })],
    [409, phone.approve({ ...card, title: 'Read a file' })],
  ]
  for (const [status, body] of bad) {
    const answer = await phone.ask('POST', path, body)
    expect(answer.status, JSON.stringify(body)).toBe(status)
    expect(deliveries(score)).toEqual([])
  }
  // Right for one phone is wrong from another.
  const second = await linkPhone(score, new MadeUpPhone('Second'))
  phones.push(second)
  expect((await second.ask('POST', path, phone.approve(card))).status).toBe(403)
  expect(deliveries(score)).toEqual([])
  expect((await phone.ask('POST', path, phone.approve(card))).status).toBe(202)
})

test('a refusal needs no fingerprint, and nothing is run', async () => {
  const { score, phone, card } = await asked()
  const answer = await phone.ask('POST', `/waiting/approvals/${card.id}`, { choice: 'refuse' })
  expect(answer.json).toEqual({ state: 'refused' })
  expect(deliveries(score)).toEqual([{ choice: 'deny' }])
})

test('what the phone can’t show whole, or doesn’t know, is answered in Score, and the card says so', async () => {
  const { score, phone, card, cardNow } = await asked()
  const read = () => score.api<Parameters<typeof approvalCard>[1]>('GET', `/api/approvals/${card.id}`) // prettier-ignore
  const approval = await read()
  const make = (change: object, approves = true) =>
    score.server.db.read((sqlite) => approvalCard(sqlite, { ...approval, ...change }, approves, { commandOnPhone, callsOnPhone, showsAll })) // prettier-ignore
  expect(make({}).onlyInScore).toBeNull()
  const changes: Record<string, object> = {
    'a field of the time after this app': { lease: { id: 'a' } },
    'not of one of Score’s agents': { origin: 'gateway' },
    'not to be answered now': { actionable: false },
    'only for good': { choices: ['always', 'deny'] },
    'a hidden sign': { command: 'rm -rf b\u200build' },
    'words that run backwards': { command: 'rm -rf \u202Ebuild' },
    'something taken out': { command: 'echo [redacted]' },
    'nobody knows where': { sandbox: undefined },
    'too long': { command: `echo ${'a '.repeat(3000)}` },
    'other rights': { command: 'cd app && sudo make install' },
    'what Score never runs': { command: 'cd app; rm -rf /' },
    'a letter that looks like another': { command: 'rm -rf b\u{443}ild' },
  }
  for (const [name, change] of Object.entries(changes))
    expect(make(change).onlyInScore, name).toMatch(/answered in Score/)
  expect(make({}, false).onlyInScore).toMatch(/no fingerprint reader/)

  // And the server holds to it, whatever the phone sends.
  score.server.db.sqlite.prepare("UPDATE approvals SET command = 'sudo ls' WHERE id = ?").run(card.id) // prettier-ignore
  const now = await cardNow()
  expect(now.onlyInScore).toMatch(/answered in Score/)
  const refused = await phone.ask('POST', `/waiting/approvals/${card.id}`, phone.approve(now))
  expect([refused.status, refused.json.error.code]).toEqual([403, 'only_in_score'])
  expect(deliveries(score)).toEqual([])
})

test('a command that Score can’t judge is approved where all of it stands, and the card says so (decision 274)', async () => {
  const { score, phone, card, cardNow } = await asked()
  const command = 'npm test 2>&1 | tail -5 && git push origin "$(git branch --show-current)"'
  const put = score.server.db.sqlite.prepare('UPDATE approvals SET command = ? WHERE id = ?')
  put.run(command, card.id)
  const now = await cardNow()
  expect(now).toMatchObject({ command, onlyInScore: null })
  expect(now.lines).toContain('Score can’t tell everything that this command starts.')
  // The line is signed too: without it, it is another card.
  const path = `/waiting/approvals/${card.id}`
  const lines = now.lines.filter((line) => !line.startsWith('Score can’t tell'))
  expect((await phone.ask('POST', path, phone.approve({ ...now, lines }))).status).toBe(409)
  expect((await phone.ask('POST', path, phone.approve(now))).status).toBe(202)
  expect(deliveries(score)).toEqual([{ choice: 'once' }])
})

test('an approval that changed after the person read it needs a new look', async () => {
  const { score, phone, card, cardNow } = await asked()
  score.server.db.sqlite.prepare("UPDATE approvals SET command = 'rm -rf dist' WHERE id = ?").run(card.id) // prettier-ignore
  const late = await phone.ask('POST', `/waiting/approvals/${card.id}`, phone.approve(card))
  expect([late.status, late.json.error.code]).toEqual([409, 'changed'])
  expect(deliveries(score)).toEqual([])
  const now = await cardNow()
  expect(now.command).toBe('rm -rf dist')
  expect((await phone.ask('POST', `/waiting/approvals/${card.id}`, phone.approve(now))).status).toBe(202) // prettier-ignore
})

test('a phone that was removed can’t approve with a signature it made before', async () => {
  const { score, phone, card } = await asked()
  const body = phone.approve(card)
  const sending = phone.ask('POST', `/waiting/approvals/${card.id}`, body).catch(() => null)
  score.server.db.sqlite.exec('DELETE FROM phones')
  const answer = await sending
  if (answer) expect(answer.status).toBe(401)
  expect(deliveries(score)).toEqual([])
})

test('a question is answered with one of its choices, and what only Score can answer is a line', async () => {
  const { score } = await withDoor()
  const phone = await linkPhone(score)
  phones.push(phone)
  const { items: chats } = AppChatsSchema.parse(await phone.good('GET', '/chats'))
  const chat = chats.find(({ agentId }) => agentId === 'designer')!
  await phone.good('POST', `/chats/${chat.id}/messages`, { key: randomUUID(), text: 'Please ask me to pick' }) // prettier-ignore
  const pending = "SELECT 1 FROM agent_questions WHERE status = 'pending' AND profile = 'designer'"
  await until(() => rowsOf(score, pending).length > 0)
  const { items } = AppWaitingSchema.parse(await phone.good('GET', '/waiting'))
  const question = items.find((one) => one.kind === 'question' && one.agentId === 'designer')
  if (question?.kind !== 'question') throw new Error('No question')
  const answer = question.options[0] ?? 'The first one'
  const path = `/waiting/questions/${question.id}`
  expect((await phone.ask('POST', path, { answer: question.many ? [answer] : answer })).status).toBe(202) // prettier-ignore
  await until(() => rowsOf(score, "SELECT 1 FROM agent_questions WHERE status = 'answered' AND profile = 'designer'").length > 0) // prettier-ignore
  expect((await phone.ask('POST', path, { answer })).status).toBeGreaterThanOrEqual(400)
  for (const one of items) if (one.kind === 'other') expect(one.text).toMatch(/\.$/)
})
