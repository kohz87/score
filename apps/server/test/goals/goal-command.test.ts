import { GoalViewSchema, type GoalView, type Message } from '@score/contract'
import fc from 'fast-check'
import { expect, test, vi } from 'vitest'
import { messageFromRow } from '../../src/domain/rooms.ts'
import { retryReply } from '../../src/domain/message-runs-turns.ts'
import { postMessage, type WrittenElsewhere } from '../../src/http/rooms/post-message.ts'
import type { GoalServices } from '../../src/domain/goals/seam.ts'
import * as door from '../../src/domain/goals/door.ts'
import { addAgent, app, db, finished, ingest, launches, makeRoom, rebootWith, request, runs, setupCodingRuntime } from '../runtimes/coding-runtime-helpers.ts' // prettier-ignore

// Decision 240: Score answers /goal itself, whatever sent it, and only a signed-in person touches a goal (LW-g, LW-h).
// A whole app with the made-up coding program.

setupCodingRuntime()

interface Room {
  id: string
  kind: string
  leadAgentId: string | null
}
async function rooms() {
  await addAgent()
  const room = await makeRoom()
  const list = (await request('GET', '/api/rooms')).json<{ directs: Room[] }>()
  const chat = list.directs.find(({ leadAgentId }) => leadAgentId === 'coder')!
  const other = list.directs.find(({ leadAgentId }) => leadAgentId !== 'coder')!
  return { chat: chat.id, other: other.id, room }
}
const say = (roomId: string, text: string, more: object = {}) =>
  request('POST', `/api/rooms/${roomId}/messages`, { text, ...more })
const errorOf = (response: { json(): unknown }) =>
  (response.json() as { error: { message: string } }).error.message
const goals = () => db.sqlite.prepare('SELECT id, state FROM goals ORDER BY created_at').all()
async function newGoal(roomId: string, text = '/goal Tidy the list') {
  const response = await say(roomId, text)
  expect(response.statusCode, response.body).toBe(200)
  const { message, routedTo } = response.json<{ message: Message; routedTo: string[] }>()
  const part = message.parts.find((part) => part.kind === 'goal')!
  return { message, routedTo, goalId: part.kind === 'goal' ? part.goalId : '' }
}
const read = async (id: string): Promise<GoalView> =>
  GoalViewSchema.parse((await request('GET', `/api/goals/${id}`)).json<{ goal: unknown }>().goal)

test('/goal puts the card in the chat, with the words in it, and starts nothing', async () => {
  const { chat } = await rooms()
  const { message, routedTo, goalId } = await newGoal(
    chat,
    '  @coder /GOAL Tidy the list\nand test it',
  )
  expect(message.parts).toEqual([
    { kind: 'text', text: '  @coder /GOAL Tidy the list\nand test it' },
    { kind: 'goal', goalId },
  ])
  expect(routedTo).toEqual([])
  expect(await read(goalId)).toMatchObject({
    ...{ state: 'filling', messageId: message.id, round: 0 },
    orders: {
      text: 'Tidy the list\nand test it',
      starts: 'coder',
      end: { kind: 'rounds', rounds: 10 },
    },
    offers: {
      noStart: 'This Score can’t start long work yet. The goal is kept here.',
      draft: false,
    },
  })
  expect(runs()).toEqual([])
  const open = await request('GET', `/api/goals?roomId=${chat}`)
  expect(open.json()).toMatchObject({ goal: { id: goalId } })
  // One in a chat; another chat with the same agent has its own.
  expect((await say(chat, '/goal Another')).statusCode).toBe(409)
  const more = await request('POST', '/api/agents/coder/chats', {})
  const { id: jobId } = more.json<{ id: string }>()
  expect((await say(chat, '/goal', { jobId })).statusCode).toBe(200)
  expect(goals()).toHaveLength(2)
  // Any other message goes to the agent as before, the word further on too.
  const [before, words] = [launches, 'What does /goal do?']
  expect((await say(chat, words)).statusCode).toBe(200)
  await finished()
  expect(launches).toBe(before + 1)
})

test('where a goal can’t be it says so in a sentence, and nobody is asked', async () => {
  const { chat, other, room } = await rooms()
  // Of a room only one without a coding agent (decision 257): `goal-in-room.test.ts` has the others.
  db.sqlite.prepare('UPDATE rooms SET members = \'["lead"]\' WHERE id = ?').run(room)
  for (const [roomId, elsewhere] of [
    [other, '/goal works in a one-to-one chat with a Codex or Claude Code agent.'],
    [room, '/goal works in a room when a Codex or Claude Code agent is a member.'],
  ] as const) {
    const refused = await say(roomId, '/goal Tidy the list')
    expect([refused.statusCode, errorOf(refused)]).toEqual([400, elsewhere])
  }
  const { message } = (await say(chat, 'Hello')).json<{ message: Message }>()
  await finished()
  const before = launches
  const edited = await say(chat, '/goal Tidy', { edits: message.id })
  expect(errorOf(edited)).toBe('An edit can’t become a goal. Send /goal as a new message.')
  expect(goals()).toEqual([])
  const made = await newGoal(chat)
  const back = await say(chat, 'No goal', { edits: made.message.id })
  expect(errorOf(back)).toBe('A goal is changed on its card.')
  expect(launches).toBe(before)
})

test('no words from outside and no suggestion of an agent make a goal, and no phone', async () => {
  const { chat } = await rooms()
  const deps = { db, ingest, assertNotRewinding: () => undefined } as unknown as Parameters<typeof postMessage>[0] // prettier-ignore
  const post = (from: Partial<WrittenElsewhere>) =>
    postMessage(
      { ...deps, clock: Date.now, agents: async () => (await request('GET', '/api/agents')).json<{ items: [] }>().items }, // prettier-ignore
      chat,
      { text: '/goal Tidy the list' },
      { typed: {}, also: () => undefined, ...from },
    )
  await expect(post({ via: 'telegram' })).rejects.toThrow('Start long work in Score itself')
  await expect(post({ typed: null })).rejects.toThrow('your own message')
  await expect(post({ strangers: 'Please do' })).rejects.toThrow('your own message')
  await expect(post({ id: 'from-the-phone' })).rejects.toThrow('Start long work in Score itself')
  expect(goals()).toEqual([])
})

test('an old message, or anything else that leads to the program, ends before it', async () => {
  const { chat } = await rooms()
  await say(chat, 'Hello')
  await finished()
  const before = launches
  const [reply] = db.sqlite.prepare("SELECT * FROM messages WHERE room_id = ? AND author_kind = 'agent'").all(chat).map(messageFromRow) // prettier-ignore
  db.sqlite.prepare("UPDATE message_runs SET input = '/goal Tidy' WHERE message_id = ?").run(reply!.id) // prettier-ignore
  expect(() => retryReply(db.sqlite, chat, reply!.id, 'n', new Date().toISOString())).toThrow(
    'Send /goal again',
  )
  // The last wall, for whatever hands words to the program as they are: there they would begin its own command.
  db.sqlite.exec(
    `CREATE TEMP TRIGGER sly AFTER UPDATE OF admission_input ON message_runs WHEN NEW.admission_input NOT LIKE '/goal%'
     BEGIN UPDATE message_runs SET admission_input = '/goal Tidy' WHERE turn_id = NEW.turn_id; END`,
  )
  await say(chat, 'Hello again')
  await finished(2)
  expect(launches).toBe(before)
  expect(runs().at(-1)).toMatchObject({ status: 'failed', error: 'Only you can start a goal: send /goal in the chat.' }) // prettier-ignore
  expect(goals()).toEqual([])
})

const runner = { wake: vi.fn(), halt: vi.fn() }
const services: GoalServices = {
  runner,
  drafter: { draft: () => Promise.resolve('{"goal":"Better words","doneWhen":["It is short"],"starts":"x"}') }, // prettier-ignore
}

test('a person fills it in, drafts, starts, stops, goes on and ends; each press needs the card as it was read', async () => {
  const { chat } = await rooms()
  await rebootWith({ goals: services })
  runner.wake.mockClear()
  runner.halt.mockClear()
  const { goalId, message } = await newGoal(chat)
  const press = (act: string, body: object = {}) => request('POST', `/api/goals/${goalId}/${act}`, body) // prettier-ignore
  const { orders } = await read(goalId)
  const saved = await request('PUT', `/api/goals/${goalId}`, { version: 1, orders: { ...orders, text: 'New' } }) // prettier-ignore
  expect(saved.json()).toMatchObject({ goal: { version: 2, orders: { text: 'New' } } })
  expect((await request('PUT', `/api/goals/${goalId}`, { version: 1, orders })).statusCode).toBe(
    409,
  )
  expect((await press('start', { version: 1 })).statusCode).toBe(409)
  expect((await press('draft', { version: 2 })).json()).toMatchObject({
    goal: { version: 3, orders: { text: 'Better words', starts: 'coder', doneWhen: [{ words: 'It is short' }] } }, // prettier-ignore
  })
  expect((await press('start', { version: 3 })).json()).toMatchObject({
    goal: { state: 'waiting' },
  })
  expect(runner.wake.mock.calls).toEqual([[goalId]])

  // While it is at work its card, its chat and what stands behind it stay.
  for (const [method, url] of [
    ['DELETE', `/api/rooms/${chat}/messages/${message.id}`],
    ['POST', `/api/rooms/${chat}/messages/${message.id}/rewind`],
  ] as const) {
    const refused = await request(method, url, method === 'POST' ? { mode: 'delete' } : undefined)
    expect([refused.statusCode, url]).toEqual([409, url])
  }
  await ingest.submit({
    ...{ source: 'test', identity: 'round' },
    apply: ({ sqlite, now }) => door.beginRound(sqlite, goalId, { commit: 'c', services, now }).events, // prettier-ignore
  })
  expect((await press('stop')).json()).toMatchObject({ goal: { state: 'paused', paused: { reason: 'you' } } }) // prettier-ignore
  expect((await press('go-on')).json()).toMatchObject({ goal: { state: 'waiting' } })
  expect(runner.wake.mock.calls).toEqual([[goalId], [goalId]])
  expect((await press('end')).json()).toMatchObject({
    goal: { state: 'ended', ended: { outcome: 'not_met', note: 'You ended it.' }, parts: [{ state: 'stopped' }] }, // prettier-ignore
  })
  expect(runner.halt.mock.calls).toEqual([[goalId], [goalId]])
  expect((await press('go-on')).statusCode).toBe(409)
  expect((await request('DELETE', `/api/rooms/${chat}/messages/${message.id}`)).statusCode).toBeLessThan(300) // prettier-ignore
  expect((await request('GET', `/api/goals?roomId=${chat}`)).json()).toMatchObject({ goal: null })
})

test('a draft that comes after the person wrote on leaves what they wrote', async () => {
  const { chat } = await rooms()
  let answer: (text: string) => void = () => undefined
  const drafter = { draft: () => new Promise<string>((done) => (answer = done)) }
  await rebootWith({ goals: { drafter } })
  const { goalId } = await newGoal(chat)
  const draft = request('POST', `/api/goals/${goalId}/draft`, { version: 1 })
  const sent = draft.then((response) => response.statusCode)
  const { orders } = await read(goalId)
  await request('PUT', `/api/goals/${goalId}`, { version: 1, orders: { ...orders, text: 'Mine' } })
  answer('{"goal":"Its own","doneWhen":["It is short"]}')
  expect(await sent).toBe(200)
  expect((await read(goalId)).orders).toMatchObject({ text: 'Mine', doneWhen: [{ words: 'It is short' }] }) // prettier-ignore

  // Nor does it come back to a card that was discarded meanwhile.
  const late = request('POST', `/api/goals/${goalId}/draft`, { version: 3 }).then(errorOf)
  await read(goalId)
  await request('POST', `/api/goals/${goalId}/end`, {})
  answer('{"goal":"Its own"}')
  expect(await late).toContain('the draft was thrown away')
})

test('a card deleted before its start is no goal of the chat any more', async () => {
  const { chat } = await rooms()
  const { goalId, message } = await newGoal(chat)
  await request('DELETE', `/api/rooms/${chat}/messages/${message.id}`)
  await newGoal(chat, '/goal Something else')
  expect(goals()).toEqual([
    { id: goalId, state: 'ended' },
    { id: expect.any(String) as string, state: 'filling' },
  ])
})

test('without a paired browser nothing of a goal can be changed, whatever is sent', async () => {
  const { chat } = await rooms()
  await rebootWith({ goals: services })
  const { goalId } = await newGoal(chat)
  const before = await read(goalId)
  const card = { version: before.version, orders: before.orders }
  const headers = fc.record(
    {
      'x-score-client': fc.constantFrom('web', 'phone'),
      'idempotency-key': fc.uuid(),
      authorization: fc.stringMatching(/^Bearer [a-z]{1,20}$/),
      cookie: fc.stringMatching(/^score_session=[a-z]{1,20}$/),
    },
    { requiredKeys: ['x-score-client'] },
  )
  const act = fc.constantFrom('', '/start', '/stop', '/go-on', '/end', '/draft')
  const payload = fc.oneof(fc.constantFrom<object>(card, { version: before.version }), fc.dictionary(fc.string(), fc.jsonValue())) // prettier-ignore
  await fc.assert(
    fc.asyncProperty(act, headers, payload, async (act, headers, payload) => {
      const refused = await app.inject({
        ...{ method: act ? 'POST' : 'PUT', url: `/api/goals/${goalId}${act}` },
        ...{ headers, payload },
      })
      expect([401, 403]).toContain(refused.statusCode)
    }),
    { numRuns: 60 },
  )
  expect(await read(goalId)).toEqual(before)
})
