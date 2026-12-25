import { MessageSchema } from '@score/contract'
import fc from 'fast-check'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { openTalk, type Talk } from './room-talk-helpers.ts'

// S6-2: an agent that is named but isn't in the room gets no turn, whichever way in. The message says so, and one press adds
// the agent and passes the message on once.

let talk: Talk
let room: string
beforeEach(async () => {
  talk = await openTalk()
  room = await roomOf('exchanges', ['lead', 'builder'])
})
afterEach(() => talk.close())

let made = 0
async function roomOf(routing: 'exchanges' | 'mentions', members: string[], lead = 'lead') {
  const payload = { name: `small-${++made}`, leadAgentId: lead, members }
  const { id } = (await talk.request('POST', '/api/rooms', payload)).json<{ id: string }>()
  talk.db.sqlite.prepare('UPDATE rooms SET routing = ? WHERE id = ?').run(routing, id)
  return id
}
const lines = (id: string) => {
  const row = talk.db.sqlite.prepare('SELECT parts FROM messages WHERE id = ?').get(id)
  return MessageSchema.shape.parts
    .parse(JSON.parse(String(row!['parts'])))
    .filter((part) => part.kind === 'notice')
}
const turns = (where = room) =>
  talk.db.sqlite
    .prepare('SELECT agent_id FROM message_runs WHERE room_id = ? ORDER BY rowid')
    .all(where)
    .map((row) => String(row['agent_id']))
const members = (where = room) =>
  JSON.parse(
    String(talk.db.sqlite.prepare('SELECT members FROM rooms WHERE id = ?').get(where)!['members']),
  ) as string[]
const press = (id: string, agentId = 'reviewer', where = room) =>
  talk.request('POST', `/api/rooms/${where}/messages/${id}/add`, { agentId })
const open = (agentId: string, more: object = {}) => ({
  ...{ kind: 'notice', code: 'not_in_room', text: `${agentId} isn’t in this room.` },
  outside: [agentId],
  add: { agentId, state: 'open', ...more },
})

test.each(['exchanges', 'mentions'] as const)(
  'in a room with %s a named outsider gets no turn, whoever is there does',
  async (routing) => {
    room = await roomOf(routing, ['lead', 'builder'])
    const both = await talk.say(room, '@builder and @reviewer, look at this')
    expect([turns(), lines(both)]).toEqual([['builder'], [open('reviewer')]])
    const chosen = await talk.say(room, 'You two', { to: ['designer', 'lead'] })
    expect([turns(), lines(chosen)]).toEqual([['builder', 'lead'], [open('designer')]])
    // Meant for somebody who isn't there, so for nobody else either.
    const alone = await talk.say(room, '@reviewer look at this')
    expect([turns(), lines(alone)]).toEqual([['builder', 'lead'], [open('reviewer')]])
    expect(talk.started.map(({ agentId }) => agentId)).not.toContain('reviewer')
  },
)

test('one press adds the agent and passes the message on; a second one changes nothing', async () => {
  const id = await talk.say(room, '@reviewer look at this')
  const [first, second] = await Promise.all([press(id), press(id)])
  expect([first.statusCode, second.statusCode]).toEqual([200, 200])
  await press(id)
  expect([members(), turns()]).toEqual([['lead', 'builder', 'reviewer'], ['reviewer']])
  expect(talk.started.at(-1)).toMatchObject({ agentId: 'reviewer' })
  expect(talk.started.at(-1)!.input).toContain('@reviewer look at this')
  expect(lines(id)).toEqual([
    {
      ...{ kind: 'notice', code: 'not_in_room' },
      text: 'reviewer was added and has this message.',
      outside: ['reviewer'],
      add: { agentId: 'reviewer', state: 'added' },
    },
  ])
  // From now on it is a member like any other.
  await talk.end('reviewer')
  const next = await talk.say(room, '@reviewer and this')
  expect([turns(), lines(next)]).toEqual([['reviewer', 'reviewer'], []])
})

test('somebody added in the meantime is only given the message', async () => {
  const id = await talk.say(room, '@reviewer look at this')
  talk.db.sqlite
    .prepare(`UPDATE rooms SET members = '["lead","builder","reviewer"]' WHERE id = ?`)
    .run(room)
  expect((await press(id)).statusCode).toBe(200)
  expect([members(), turns()]).toEqual([['lead', 'builder', 'reviewer'], ['reviewer']])
})

test('only a line of the message can be pressed, and not one of a message that was changed', async () => {
  const id = await talk.say(room, '@reviewer look at this')
  expect((await press(id, 'designer')).statusCode).toBe(404)
  expect((await press('nothing')).statusCode).toBe(404)
  const edited = await talk.say(room, '@reviewer @designer look at that', { edits: id })
  expect((await press(id)).statusCode).toBe(404)
  expect([lines(edited), turns(), members()]).toEqual([
    [open('reviewer'), open('designer')],
    [],
    ['lead', 'builder'],
  ])
  expect((await press(edited, 'designer')).statusCode).toBe(200)
  expect([turns(), lines(edited)[0]]).toEqual([['designer'], open('reviewer')])
})

test('the model and “plan first” go with the message', async () => {
  const id = await talk.say(room, '/model other-model @reviewer look', { planFirst: true })
  expect(lines(id)).toEqual([open('reviewer', { model: 'other-model', planner: 'reviewer' })])
  expect((await press(id)).statusCode).toBe(200)
  const turn = talk.db.sqlite.prepare('SELECT * FROM message_runs WHERE room_id = ?').get(room)
  expect(turn).toMatchObject({ agent_id: 'reviewer', model: 'other-model', plan_first: 1 })
  expect(String(turn!['input'])).not.toContain('/model')
})

test('in a one-to-one its own agent answers, and nobody can be added', async () => {
  const { directs } = (await talk.request('GET', '/api/rooms')).json<{
    directs: { id: string; leadAgentId: string }[]
  }>()
  const where = directs.find((one) => one.leadAgentId === 'lead')!.id
  const id = await talk.say(where, 'What did @reviewer say?')
  expect(turns(where)).toEqual(['lead'])
  expect(lines(id)).toEqual([
    {
      ...{ kind: 'notice', code: 'not_in_room', text: 'reviewer isn’t in this chat.' },
      outside: ['reviewer'],
    },
  ])
  expect((await press(id, 'reviewer', where)).statusCode).toBe(404)
})

test('/assign to an outsider makes no task before it is added, and then one', async () => {
  const tasks = () =>
    talk.db.sqlite.prepare('SELECT assignee, title, room_id FROM score_tasks').all()
  const id = await talk.say(room, '/assign @reviewer Check the notes')
  expect([tasks(), turns(), lines(id)]).toEqual([[], [], [open('reviewer')]])
  await Promise.all([press(id), press(id)])
  await press(id)
  expect(tasks()).toEqual([{ assignee: 'reviewer', title: 'Check the notes', room_id: room }])
  expect([members(), turns()]).toEqual([['lead', 'builder', 'reviewer'], []])
})

test('“Run again” for an agent that left the room starts nothing and offers to add it', async () => {
  const id = await talk.say(room, '@builder look at this')
  await talk.end('builder')
  const reply = String(
    talk.db.sqlite.prepare('SELECT message_id FROM message_runs WHERE room_id = ?').get(room)![
      'message_id'
    ],
  )
  talk.db.sqlite.prepare(`UPDATE rooms SET members = '["lead"]' WHERE id = ?`).run(room)
  for (const body of [{}, { another: true }]) {
    const again = await talk.request('POST', `/api/rooms/${room}/messages/${reply}/retry`, body)
    expect([again.statusCode, again.json().error.code]).toEqual([409, 'not_in_room'])
    expect([turns(), lines(id)]).toEqual([['builder'], [open('builder')]])
  }
  expect((await press(id, 'builder')).statusCode).toBe(200)
  expect([members(), turns()]).toEqual([
    ['lead', 'builder'],
    ['builder', 'builder'],
  ])
  expect(talk.at('builder')).toBeDefined()
})

test.each(['exchanges', 'mentions'] as const)(
  'in a room with %s an agent’s own mention of an outsider starts nothing, and the agent is told',
  async (routing) => {
    room = await roomOf(routing, ['lead', 'builder'])
    await talk.say(room, '@builder begin')
    await talk.end('builder', { text: 'Done. @reviewer, please check it.' })
    expect(turns()).toEqual(['builder'])
    const said = talk.db.sqlite
      .prepare("SELECT id FROM messages WHERE room_id = ? AND author_agent_id = 'builder'")
      .get(room)
    expect(lines(String(said!['id']))).toEqual([
      {
        ...{ kind: 'notice', code: 'not_in_room' },
        text: 'reviewer isn’t in this room, so the mention reached nobody.',
        outside: ['reviewer'],
      },
    ])
    await talk.say(room, '@builder go on')
    const told = 'About your last message: reviewer isn’t in this room'
    expect(talk.started.at(-1)!.input).toContain(told)
    await talk.end('builder', { text: 'All done.' })
    await talk.say(room, '@builder and now?')
    expect(talk.started.at(-1)!.input).not.toContain(told)
  },
)

test('property: only who is in the room ever gets a turn, and each outsider a line', async () => {
  const everybody = ['lead', 'builder', 'reviewer', 'designer']
  await fc.assert(
    fc.asyncProperty(
      fc.subarray(everybody, { minLength: 1 }),
      fc.subarray(everybody),
      fc.subarray(everybody),
      fc.constantFrom('exchanges' as const, 'mentions' as const),
      async (here, to, mentioned, routing) => {
        const where = await roomOf(routing, here, here[0])
        const words = ['Look', ...mentioned.map((id) => `@${id}`)].join(' ')
        const id = await talk.say(where, words, { to })
        const called = [...new Set([...to, ...mentioned])]
        const inside = called.filter((agent) => here.includes(agent))
        const outside = called.filter((agent) => !here.includes(agent))
        expect(turns(where)).toEqual(called.length ? inside : [here[0]])
        expect(lines(id)).toEqual(outside.map((agent) => open(agent)))
        for (const agent of outside) await press(id, agent, where)
        expect(turns(where).slice().sort()).toEqual(
          called.length ? [...inside, ...outside].sort() : [here[0]],
        )
        expect(members(where).slice().sort()).toEqual([...new Set([...here, ...outside])].sort())
      },
    ),
    { numRuns: 30 },
  )
}, 60_000)

test('a plan with a step for an outsider isn’t started before that agent is in the room', async () => {
  await talk.say(room, 'Ship it', { planFirst: true })
  await talk.end('lead', { text: '- [ ] @builder Build it\n- [ ] @reviewer Review it' })
  const { id } = talk.db.sqlite
    .prepare("SELECT id FROM messages WHERE room_id = ? AND author_agent_id = 'lead'")
    .get(room) as { id: string }
  const start = () => talk.request('POST', `/api/rooms/${room}/messages/${id}/plan/start`, {})
  const tasks = () => talk.db.sqlite.prepare('SELECT assignee FROM score_tasks ORDER BY n').all()
  const refused = await start()
  expect([refused.statusCode, refused.json().error]).toMatchObject([
    409,
    { code: 'not_in_room', message: expect.stringContaining('reviewer isn’t in this room.') },
  ])
  expect(tasks()).toEqual([])
  talk.db.sqlite
    .prepare(`UPDATE rooms SET members = '["lead","builder","reviewer"]' WHERE id = ?`)
    .run(room)
  expect((await start()).statusCode).toBe(200)
  expect(tasks()).toEqual([{ assignee: 'builder' }, { assignee: 'reviewer' }])
})
