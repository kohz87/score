import { AppWaitingSchema, type AppApproval, type Approval } from '@score/contract'
import { sign } from 'node:crypto'
import { afterEach, expect, test } from 'vitest'
import { approvalBytes } from '../../src/phone/proofs.ts'
import { rowsOf, say, settled, until } from '../score/join-helpers.ts'
import { addWorker, toolRows } from '../score/tools-join-helpers.ts'
import { linkPhone, withDoor } from './door-helpers.ts'
import type { MadeUpPhone } from './made-up-phone.ts'

// Decision 281, through the real door: the yes for the rest of the job, and nothing that is taken for it.

const phones: MadeUpPhone[] = []
afterEach(() => phones.splice(0).forEach((phone) => phone.leave()))

async function asked() {
  const { score } = await withDoor()
  const phone = await linkPhone(score)
  phones.push(phone)
  const { chat, id } = await addWorker(score)
  const run = await say(score, chat, 'Tidy up [fake:dangerous]')
  const cardNow = async () => {
    const { items } = AppWaitingSchema.parse(await phone.good('GET', '/waiting'))
    return items.find((one): one is AppApproval => one.kind === 'approval' && one.agentId === id)
  }
  await until(() => rowsOf(score, 'SELECT 1 FROM approvals WHERE run_id = ?', run)[0])
  const card = (await cardNow())!
  return {
    ...{ score, phone, chat, id, run, card, cardNow },
    send: (body: object) => phone.ask('POST', `/waiting/approvals/${card.id}`, body),
    answers: () => rowsOf(score, 'SELECT choice FROM approval_deliveries WHERE approval_id = ?', card.id), // prettier-ignore
    grants: () => rowsOf(score, 'SELECT approval_id, agent_id, session_id, ended_at FROM score_grants WHERE agent_id = ?', id), // prettier-ignore
  }
}

test('the card says what it covers in Score’s words, and the finger allows that for this job alone, once', async () => {
  const w = await asked()
  const { score, phone, card, chat, run } = w
  const { grant } = await score.api<Approval>('GET', `/api/approvals/${card.id}`)
  expect(grant).toMatch(/this command|same reasons/)
  expect(card).toMatchObject({ forJob: grant, onlyInScore: null })
  const answer = await w.send(phone.approveForJob(card))
  expect([answer.status, answer.json.state]).toEqual([202, 'approved'])
  await settled(score, run)
  const [asks] = rowsOf(score, 'SELECT session_id FROM runs WHERE id = ?', run)
  const grants = [{ approval_id: card.id, agent_id: w.id, session_id: asks!['session_id'], ended_at: null }] // prettier-ignore
  expect(w.grants()).toEqual(grants)
  // Once more, with either yes: nothing is added.
  for (const body of [phone.approveForJob(card), phone.approve(card), { choice: 'refuse' }])
    expect((await w.send(body)).status).toBe(409)
  expect(w.answers()).toEqual([{ choice: 'session' }])
  // The same again in this chat asks nobody.
  const next = await say(score, chat, 'Tidy up [fake:dangerous]')
  await settled(score, next)
  expect(toolRows(score, next)).toMatchObject([{ allowed_by: 'grant', approval_id: card.id }])
  expect(w.grants()).toEqual(grants)
})

test('a yes for once stays one, also after it is sent as the other', async () => {
  const w = await asked()
  const { phone, card, score } = w
  const once = phone.approve(card)
  const job = phone.approveForJob(card)
  const { digest } = card
  const words = card.forJob!
  const signedBy = (key: typeof phone.approval, covers: string, id = phone.id, of = card.id) =>
    sign('sha256', approvalBytes({ phoneId: id, approvalId: of, digest, covers }), key.privateKey).toString('base64url') // prettier-ignore
  const bad: [number, object][] = [
    [403, { ...job, signature: once.signature }],
    [403, { ...once, signature: job.signature }],
    // What somebody between them could leave out, add or change.
    [400, { ...once, choice: 'approve_job' }],
    [400, { ...once, covers: words }],
    [400, { ...job, choice: 'approve' }],
    [400, { ...job, choice: 'session' }],
    [400, { ...job, ticked: [1] }],
    [400, { ...job, covers: '' }],
    [409, { ...job, covers: `${words} ` }],
    [409, phone.approveForJob(card, 'Exactly this command')],
    [409, phone.approveForJob({ ...card, command: 'rm -rf dist' })],
    [403, { ...job, signature: signedBy(phone.approval, 'Exactly this command') }],
    [403, { ...job, signature: signedBy(phone.tls, words) }],
    [403, { ...job, signature: signedBy(phone.approval, words, 'another phone') }],
    [403, { ...job, signature: signedBy(phone.approval, words, phone.id, 'another') }],
  ]
  for (const [status, body] of bad) {
    expect((await w.send(body)).status, JSON.stringify(body)).toBe(status)
    expect(w.answers()).toEqual([])
  }
  expect((await w.send(once)).status).toBe(202)
  await settled(score, w.run)
  expect(w.answers()).toEqual([{ choice: 'once' }])
  expect(w.grants()).toEqual([])
})

test('the server looks at the words of this moment: others, or none, and nothing is allowed', async () => {
  const w = await asked()
  const { sqlite } = w.score.server.db
  const job = w.phone.approveForJob(w.card)
  const set = (sql: string) => sqlite.prepare(`UPDATE approvals SET ${sql} WHERE id = ?`).run(w.card.id) // prettier-ignore
  for (const change of [
    "grant_text = 'Exactly this command'",
    "grant_text = ''",
    'choices = \'["once","deny"]\'',
  ]) {
    // prettier-ignore
    set(change)
    const answer = await w.send(job)
    expect([answer.status, answer.json.error.code], change).toEqual([409, 'changed'])
  }
  expect((await w.cardNow())!.forJob).toBeUndefined()
  expect(w.answers()).toEqual([])
  expect(w.grants()).toEqual([])
  // The yes for once says nothing about them, so it still counts.
  expect((await w.send(w.phone.approve(w.card))).status).toBe(202)
  expect(w.answers()).toEqual([{ choice: 'once' }])
})

test.each(['late', 'after a Stop', 'refused before', 'of a removed phone'] as const)(
  '%s: it leaves nothing that is allowed',
  async (when) => {
    const w = await asked()
    const { score, phone, card, run } = w
    const job = phone.approveForJob(card)
    if (when === 'late')
      score.server.db.sqlite.prepare('UPDATE approvals SET expires_at = ? WHERE id = ?').run('2026-01-01T00:00:00.000Z', card.id) // prettier-ignore
    if (when === 'after a Stop') {
      const [reply] = rowsOf(score, 'SELECT message_id FROM message_runs WHERE run_id = ?', run)
      await score.api('POST', `/api/rooms/${w.chat.roomId}/messages/${String(reply!['message_id'])}/stop`) // prettier-ignore
      await settled(score, run)
    }
    if (when === 'refused before') expect((await w.send({ choice: 'refuse' })).status).toBe(202)
    if (when === 'of a removed phone') score.server.db.sqlite.exec('DELETE FROM phones')
    const answer = await w.send(job).catch(() => null)
    expect(answer?.status ?? 401).toBeGreaterThanOrEqual(400)
    expect(w.answers().filter(({ choice }) => choice === 'session')).toEqual([])
    expect(w.grants()).toEqual([])
  },
)
