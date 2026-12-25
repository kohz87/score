import { beforeEach, expect, test } from 'vitest'
import { storeAgent as showAgent } from '../../src/domain/agents.ts'
import { targetProblem } from '../../src/domain/triggers/trigger-target.ts'
import { live } from '../../src/domain/triggers/trigger-rows.ts'
import { originOfTurn } from '../../src/domain/work/origin.ts'
import { storeAgent } from '../engines/engines-helpers.ts'
import {
  createWebhookTestHelpers,
  db,
  headers,
  ingest,
  port,
  scheduler,
  setupWebhooksTest,
  ticket,
  TRIGGER,
  type WebhooksTestState,
} from './webhooks-helpers.ts'

// RT.U3-16: a trigger whose calls go to one agent. Each is a job of its own in that agent's chat.

const state = {} as WebhooksTestState
const { call, jobs } = createWebhookTestHelpers(state)
setupWebhooksTest(state)

let key = 0
const send = (method: 'POST' | 'PATCH' | 'DELETE', url: string, payload: object = {}) =>
  state.app.inject({
    ...{ method, url, payload },
    headers: { ...headers, 'idempotency-key': `one-agent-${++key}` },
  })
/** The team, as the server knows it once Hermes has listed it. */
beforeEach(async () => {
  for (const agent of await port.listAgentDetails()) db.tx((tx) => showAgent(tx, agent))
})
const make = (over: object) => send('POST', '/api/triggers', { ...TRIGGER, ...over })
async function toBuilder(over: object = {}): Promise<{ id: string; secret: string }> {
  const made = await make({ agentId: 'builder', ...over })
  expect(made.statusCode, made.body).toBe(201)
  expect(made.json().trigger).toMatchObject({ agentId: 'builder', teamRoomId: null })
  return { id: made.json().trigger.id, secret: made.json().secret }
}
const body = (id: string) => JSON.stringify({ ticket: { ...ticket.ticket, id } })
const one = (sql: string, ...values: string[]) => db.sqlite.prepare(sql).get(...values)
const turnOf = (jobId: string) =>
  one('SELECT turn_id, agent_id, state FROM message_runs WHERE job_id = ?', jobId)!
const settle = async () => {
  await ingest.flushListeners()
  await ingest.drain()
}
/** The agent goes the way it does when a person removes it: its chat stays, without an agent. */
const remove = (agentId: string) =>
  db.sqlite
    .exec(`UPDATE rooms SET lead_agent_id = NULL WHERE kind = 'direct' AND lead_agent_id = '${agentId}';
    INSERT INTO agent_lifecycle (agent_id, incarnation_id, state) VALUES ('${agentId}', '${crypto.randomUUID()}', 'removed')
    ON CONFLICT (agent_id) DO UPDATE SET state = 'removed'`)

test('a call is a job of its own in the agent’s chat, for that agent alone, under the same cap', async () => {
  const { id, secret } = await toBuilder()
  const answer = await call(id, secret, body('A'))
  expect(answer.statusCode, answer.body).toBe(200)
  const job = one(
    'SELECT j.*, r.kind, r.lead_agent_id FROM jobs j JOIN rooms r ON r.id = j.room_id WHERE j.id = ?',
    answer.json().jobId,
  )!
  expect(job).toMatchObject({ kind: 'direct', lead_agent_id: 'builder', spend_cap_usd: 5 })
  expect(JSON.parse(String(job['source']))).toMatchObject({ app: 'Tickets app', triggerId: id })
  const turn = turnOf(answer.json().jobId)
  expect(turn['agent_id']).toBe('builder')
  // It is text of strangers here too.
  expect(originOfTurn(db.sqlite, String(turn['turn_id']))).toBe('outside')
  // The chat shows it apart from what the person writes there.
  const chat = await state.app.inject({ url: '/api/agents/builder/direct', headers })
  expect(
    chat.json().chats.map((one: { id: string; source: { ref: string } | null }) => one.source?.ref),
  ).toEqual([undefined, 'A'])
})

test('calls wait for each other and never for the person, nor the person for them', async () => {
  const { id, secret } = await toBuilder()
  const first = (await call(id, secret, body('A'), { webhookId: 'a' })).json().jobId as string
  const second = await call(id, secret, body('B'), { webhookId: 'b' })
  expect(second.statusCode, second.body).toBe(202)
  const roomId = String(one('SELECT room_id FROM jobs WHERE id = ?', first)!['room_id'])
  // The call's turn is at work, one more call waits, and the person's question starts at once.
  const said = await send('POST', `/api/rooms/${roomId}/messages`, { text: 'How are you?' })
  expect(said.statusCode, said.body).toBe(200)
  await settle()
  expect(turnOf(first)['state']).toBe('active')
  const mine = one(
    `SELECT m.state, m.turn_id FROM message_runs m LEFT JOIN jobs j ON j.id = m.job_id
     WHERE m.room_id = ? AND j.source IS NULL`,
    roomId,
  )!
  expect(mine['state']).toBe('active')
  expect(originOfTurn(db.sqlite, String(mine['turn_id']))).toBe('person')
  expect(jobs()).toHaveLength(1)
  // The person's answer comes, and the call that waits still waits for the job before it.
  expect((await send('POST', `/api/jobs/${first}/end`)).statusCode).toBe(200)
  await settle()
  expect(jobs().map((job) => JSON.parse(job.source).ref)).toEqual(['A', 'B'])
})

test('“close when answered” closes the agent’s job and starts the next call', async () => {
  const { id, secret } = await toBuilder({ closeWhenAnswered: true })
  await call(id, secret, body('A'), { webhookId: 'a' })
  await call(id, secret, body('B'), { webhookId: 'b' })
  for (let i = 0; i < 20 && jobs().length < 2; i += 1) {
    await scheduler.advance(5_000)
    await settle()
  }
  expect(jobs()).toHaveLength(2)
  expect(one('SELECT state FROM jobs WHERE id = ?', jobs()[0]!.id)).toEqual({ state: 'closed' })
})

test('the agent of the job is the one that reports back', async () => {
  const { id, secret } = await toBuilder({
    reportBack: { mode: 'fixed', tool: 'add_comment', args: '{"ticket":"{{source.ref}}"}' },
  })
  const jobId = (await call(id, secret, body('A'))).json().jobId as string
  db.sqlite.prepare("UPDATE message_runs SET state = 'completed' WHERE job_id = ?").run(jobId)
  state.now += 1000
  // Changed to Codex in the meantime: refused in plain words, not tried and called “not confirmed”.
  const profile = db.sqlite.prepare("UPDATE agent_profiles SET removed_at = ? WHERE id = 'builder'")
  profile.run(new Date(state.now).toISOString())
  storeAgent(db, 'builder', 'codex')
  const refused = await send('POST', `/api/jobs/${jobId}/report-back`)
  expect([refused.statusCode, refused.body]).toEqual([
    400,
    expect.stringContaining('can’t report back'),
  ])
  db.sqlite.exec("DELETE FROM coding_agents WHERE id = 'builder'")
  profile.run(null)
  const sent = await send('POST', `/api/jobs/${jobId}/report-back`)
  expect(sent.statusCode, sent.body).toBe(200)
  const asked = "SELECT agent_id FROM message_runs WHERE job_id = ? AND input LIKE 'Report back%'"
  expect(one(asked, jobId)).toEqual({ agent_id: 'builder' })
})

test('once the agent is gone its calls are refused, the card says so, and nobody else gets them', async () => {
  const { id, secret } = await toBuilder()
  await call(id, secret, body('A'), { webhookId: 'a' })
  const waiting = await call(id, secret, body('B'), { webhookId: 'b' })
  remove('builder')
  const refused = await call(id, secret, body('C'), { webhookId: 'c' })
  expect([refused.statusCode, refused.json().error]).toMatchObject([
    409,
    { code: 'target_gone', message: 'The agent of this trigger is gone. Nothing was started.' },
  ])
  expect(jobs()).toHaveLength(1)
  const listed = await state.app.inject({ url: '/api/triggers', headers })
  expect(listed.json().items[0]).toMatchObject({
    agentId: 'builder',
    problem: 'The agent of this trigger is gone.',
  })
  // What waited for that agent is let go of, though the job before it is still open.
  const { startQueued } = await import('../../src/domain/work/queue.ts')
  const roomId = String(one('SELECT room_id FROM room_queue')!['room_id'])
  db.tx((sqlite) => startQueued(sqlite, roomId, new Date(state.now).toISOString()))
  expect(one('SELECT * FROM room_queue')).toBeUndefined()
  expect(waiting.statusCode).toBe(202)
  // A new choice puts it right.
  const changed = await send('PATCH', `/api/triggers/${id}`, { agentId: 'lead' })
  expect(changed.json()).toMatchObject({ agentId: 'lead' })
  expect(changed.json().problem).toBeUndefined()
  expect((await call(id, secret, body('C'), { webhookId: 'c' })).statusCode).toBe(200)
  expect(turnOf(jobs()[1]!.id)['agent_id']).toBe('lead')
})

test('who can be chosen: an agent that is there, one or the other, and no program that works for the person only', async () => {
  storeAgent(db, 'mine', 'claude-code')
  storeAgent(db, 'coder', 'codex')
  const team = String(one("SELECT id FROM rooms WHERE role = 'team'")!['id'])
  for (const [over, says] of [
    [{ agentId: 'nobody' }, 'Choose one of your agents.'],
    [{ agentId: 'mine' }, 'works for you only'],
    [{ agentId: 'builder', teamRoomId: team }, 'bad_request'],
    [
      { agentId: 'coder', reportBack: { mode: 'fixed', tool: 'add_comment', args: '{}' } },
      'can’t report back',
    ],
  ] as const) {
    const made = await make(over)
    expect(made.statusCode, JSON.stringify(over)).toBe(400)
    expect(made.body).toContain(says)
  }
  expect((await make({ agentId: 'coder' })).statusCode).toBe(201)
})

test('a trigger made before there was a choice goes to the first team', async () => {
  const made = await make({})
  const { id } = made.json().trigger
  expect(made.json().trigger).toMatchObject({ agentId: null, teamRoomId: null })
  expect(targetProblem(db.sqlite, live(db.sqlite, id))).toBeNull()
  const jobId = (await call(id, made.json().secret, body('A'))).json().jobId
  expect(turnOf(jobId)['agent_id']).toBe('lead')
})
