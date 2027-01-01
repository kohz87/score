import { APP_ROOT, AppWaitingSchema, FIRST_PHONE_SETTINGS, type AppApproval } from '@score/contract' // prettier-ignore
import type { FastifyInstance } from 'fastify'
import { randomUUID } from 'node:crypto'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { commandOnPhone } from '../../src/app-phone-commands.ts'
import { decideApproval } from '../../src/domain/approval-decision.ts'
import { buildAppApi } from '../../src/phone/api/app.ts'
import type { AppApiDeps } from '../../src/phone/api/context.ts'
import { waitingRoutes } from '../../src/phone/api/waiting.ts'
import { keyHash } from '../../src/phone/keys.ts'
import { callsOnPhone, showsAll } from '../../src/telegram/approval-text.ts'
import { MadeUpPhone } from '../phone/made-up-phone.ts'
import { allEnded, allows, cards, grants, untilAsked } from './coding-asks-helpers.ts'
import { addAgent, db, ingest, makeRoom, outbox, request, runs, say, setupCodingRuntime } from './coding-runtime-helpers.ts' // prettier-ignore

// Decision 281 for a coding program: the phone's yes for the job goes the way of the page's, and ends where that one ends.
setupCodingRuntime()

const phone = new MadeUpPhone()
phone.id = randomUUID()
let api: FastifyInstance
beforeEach(async () => {
  await addAgent({ permission: 'workspace-write' })
  await makeRoom()
  db.sqlite
    .prepare('INSERT INTO phones (id, name, key_hash, public_key, approval_key, linked_at, settings) VALUES (?, ?, ?, ?, ?, ?, ?)') // prettier-ignore
    .run(phone.id, 'x', keyHash(phone.tls.spki), phone.tls.spki, phone.approval.spki, new Date().toISOString(), JSON.stringify(FIRST_PHONE_SETTINGS)) // prettier-ignore
  const disabled = () => []
  // All that the routes of what waits need.
  const deps: Partial<AppApiDeps> = {
    ...{ db, clock: Date.now, disabled, commandOnPhone, callsOnPhone, showsAll },
    programOf: () => null,
    guestOf: () => ({ id: phone.id, place: 'home' }),
    decide: (asked, also) => decideApproval({ db, ingest, outbox, disabled }, asked, also),
    onError: (error) => console.error(error),
  }
  api = await buildAppApi(deps as AppApiDeps, [waitingRoutes])
})
afterEach(async () => {
  await api.close()
})
const ask = (method: 'GET' | 'POST', path: string, payload?: object) =>
  api.inject({
    ...{ method, url: `${APP_ROOT}${path}`, headers: { 'x-score-app': '9' } },
    ...(payload ? { payload } : {}),
  })
async function asked(): Promise<AppApproval> {
  await say('@coder [fixture:askstwice] go')
  const [approval] = await untilAsked()
  const waits = await ask('GET', '/waiting')
  const { items } = AppWaitingSchema.parse(waits.json())
  return items.find((one): one is AppApproval => one.id === approval!.id)!
}
const send = (id: string, body: object) => ask('POST', `/waiting/approvals/${id}`, body)

test('the same command runs again without a card, and the grant is of this agent and this job', async () => {
  const card = await asked()
  expect(card).toMatchObject({
    forJob: 'Exactly this command, in this folder, until the job ends, 12 hours at most',
    onlyInScore: null,
  })
  expect((await send(card.id, phone.approveForJob(card))).statusCode).toBe(202)
  await allEnded()
  expect(cards()).toHaveLength(1)
  expect(allows().map(({ allowed_by }) => allowed_by)).toEqual(['approval', 'grant'])
  const ofAsk = db.sqlite.prepare('SELECT job_id FROM coding_asks WHERE approval_id = ?').get(card.id) // prettier-ignore
  expect(grants()).toMatchObject([
    { approval_id: card.id, agent_id: 'coder', job_id: ofAsk!['job_id'], ended_at: null },
  ])
})

test('after the yes for once it asks again', async () => {
  const card = await asked()
  expect((await send(card.id, phone.approve(card))).statusCode).toBe(202)
  const [next] = await untilAsked()
  expect(next!.id).not.toBe(card.id)
  expect((await send(next!.id, { choice: 'refuse' })).statusCode).toBe(202)
  await allEnded()
  expect(grants()).toEqual([])
})

test('after the agent’s settings changed, and after a Stop, it allows nothing and leaves no grant', async () => {
  const card = await asked()
  const set = (permission: string) =>
    db.sqlite.prepare("UPDATE coding_agents SET permission = ? WHERE id = 'coder'").run(permission)
  set('read-only')
  await send(card.id, phone.approveForJob(card))
  await allEnded()
  expect([allows(), grants()]).toEqual([[], []])

  set('workspace-write')
  const second = await asked()
  const { room_id: room, message_id: message } = db.sqlite
    .prepare('SELECT room_id, message_id FROM message_runs WHERE run_id = ?')
    .get(runs().at(-1)!.id)!
  await request('POST', `/api/rooms/${String(room)}/messages/${String(message)}/stop`)
  await allEnded(2)
  expect((await send(second.id, phone.approveForJob(second))).statusCode).toBe(409)
  expect([allows(), grants()]).toEqual([[], []])
})
