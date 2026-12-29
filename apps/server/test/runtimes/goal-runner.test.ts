import { existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { GoalPlaceResponseSchema, GoalResponseSchema, GoalWorkResponseSchema, type GoalOrders } from '@score/contract' // prettier-ignore
import { beforeEach, expect, test, vi } from 'vitest'
import { fakeGoalPlace } from '../../src/fake/goal-place.ts'
import { addAgent, calls, db, dir, launches, pidAlive, rebootWith, request, setupCodingRuntime, spawned } from './coding-runtime-helpers.ts' // prettier-ignore

// Decision 241 with the whole server and made-up programs, each a real process.

setupCodingRuntime()
let chat: string
beforeEach(async () => {
  await rebootWith({ goalPlace: fakeGoalPlace })
  for (const [id, runtime] of [
    ['atlas', 'claude-code'],
    ['birch', 'codex'],
    ['cedar', 'codex'],
  ] as const) {
    // prettier-ignore
    mkdirSync(join(dir, id))
    await addAgent({ id, name: id, runtime, workspace: join(dir, id) })
  }
  const list = (await request('GET', '/api/rooms')).json<{ directs: { id: string; leadAgentId: string }[] }>() // prettier-ignore
  chat = list.directs.find(({ leadAgentId }) => leadAgentId === 'atlas')!.id
})

const get = async (id: string) =>
  GoalResponseSchema.parse((await request('GET', `/api/goals/${id}`)).json()).goal
const work = async (id: string) =>
  GoalWorkResponseSchema.parse((await request('GET', `/api/goals/${id}/work`)).json()).work
const post = (url: string, body: object = {}) => request('POST', url, body)
const say = (text: string, room = chat) => post(`/api/rooms/${room}/messages`, { text })
async function goal(text: string, orders: Partial<GoalOrders> = {}, start = true): Promise<string> {
  expect((await say(`/goal ${text}`)).statusCode).toBe(200)
  const id = String(db.sqlite.prepare('SELECT id FROM goals ORDER BY rowid DESC').get()!['id'])
  const card = await get(id)
  const saved = await request('PUT', `/api/goals/${id}`, { version: card.version, orders: { ...card.orders, ...orders } }) // prettier-ignore
  expect(saved.statusCode, saved.body).toBe(200)
  if (!start) return id
  const started = await post(`/api/goals/${id}/start`, { version: card.version + 1 })
  expect(started.statusCode, started.body).toBe(200)
  return id
}
const becomes = (id: string, state: string) =>
  vi.waitFor(async () => expect((await get(id)).state).toBe(state), { timeout: 25_000, interval: 50 }) // prettier-ignore
const line = { id: 'a', kind: 'see' as const, words: 'All files are there.' }

test('three rounds with two agents, each in its own session, end as met; nobody else starts', async () => {
  const id = await goal('Write the files.', { added: ['birch'], doneWhen: [line] })
  await becomes(id, 'ended')
  const done = await get(id)
  expect(done).toMatchObject({ round: 3, ended: { outcome: 'met' }, lines: [{ state: 'met', by: 'birch' }] }) // prettier-ignore
  const { rounds, files, long, chat: at } = await work(id)
  expect(rounds.map(({ words }) => words)).toEqual(['Wrote file 1', 'Wrote file 2', 'Wrote file 3'])
  expect(files.map(({ path }) => path).sort()).toEqual([
    'round-1.txt',
    'round-2.txt',
    'round-3.txt',
  ])
  expect(long).toBe(false)
  // Atlas begins, Birch looks, Atlas puts together: three times, and no other program.
  expect(calls().map(({ cwd }) => cwd.split('/').at(-1))).toEqual(Array.from({ length: 3 }, () => ['atlas', 'birch', 'atlas']).flat()) // prettier-ignore
  // After its first turn each agent goes on in its session.
  expect(calls().slice(2).every(({ args }) => args.includes('--resume') || args.includes('resume'))).toBe(true) // prettier-ignore
  const notes = db.sqlite.prepare("SELECT author_agent_id AS who FROM messages m, json_each(m.parts) p WHERE m.room_id = ? AND json_extract(p.value, '$.kind') = 'goal_note'").all(chat) // prettier-ignore
  expect(notes.map(({ who }) => who)).toEqual(['atlas', 'atlas', 'atlas', 'atlas'])
  // The person can't write between the agents.
  const said = await say('Hello', at!.roomId)
  expect([said.statusCode, said.json()]).toMatchObject([409, { error: { message: expect.stringContaining('the chat where you made the goal') } }]) // prettier-ignore

  // The next goal of the chat has the same room, and so the same sessions.
  const next = await goal('More files.', { end: { kind: 'rounds', rounds: 1 } })
  await becomes(next, 'ended')
  expect((await work(next)).chat).toEqual(at)
})

const HAIKU = [
  'Agents hum at night',
  'one hand drew the staff they share',
  'morning reads the score',
]
const prompts = () => calls().map(({ prompt }) => prompt)
/** What the next turn of the chat is given. */
async function asked(text: string): Promise<string> {
  const before = launches
  expect((await say(text)).statusCode).toBe(200)
  await vi.waitFor(() => expect(launches).toBe(before + 1), { timeout: 15_000 })
  await vi.waitFor(() => expect(prompts().at(-1)).toContain(text), { timeout: 15_000 })
  const open = () => db.sqlite.prepare("SELECT count(*) AS n FROM message_runs WHERE state IN ('pending', 'active')").get()!['n'] // prettier-ignore
  await vi.waitFor(() => expect(open()).toBe(0), { timeout: 15_000 })
  return prompts().at(-1)!
}

test('a haiku: the end has the haiku itself, and the chat’s agent knows it when it is asked (LW-t-18, LW-t-19)', async () => {
  const words =
    'write a haiku about me, the developer who made score agent, then @birch review it and give me the verdict'
  const id = await goal('', { text: words })
  await becomes(id, 'ended')
  expect((await get(id)).ended).toMatchObject({ outcome: 'met' })
  const { answer, rounds } = await work(id)
  expect(rounds.map((round) => round.words)).toEqual(['Wrote the haiku, had birch review it, and passed on the verdict.']) // prettier-ignore
  for (const line of [...HAIKU, '**Verdict of birch:** approved']) expect(answer?.text).toContain(line) // prettier-ignore
  expect(answer).toMatchObject({ round: 1, text: expect.not.stringContaining('score-goal') })

  const told = await asked('what was the haiku?')
  for (const line of HAIKU) expect(told).toContain(`> ${line}`)
  expect(told).toContain(`> ${words}`)
  expect(told).toContain('It ended as met, after 1 round.')
  // Neither the bare command nor Score's lines about the goal as replies without words.
  expect(told).not.toMatch(/^you: \/goal/m)
  expect(told).not.toMatch(/^atlas:\s*$/m)
  // Once.
  expect(await asked('And another question')).not.toContain('A goal of this chat is over')
})

test('a turn whose program failed, and a new start of Score, lose nothing of what the goal said; going back behind its card does (LW-t-21, LW-t-22)', async () => {
  const id = await goal('', { text: 'write a haiku, then @birch review it' })
  await becomes(id, 'ended')
  await rebootWith({ goalPlace: fakeGoalPlace })
  expect(await asked('Fails. [fixture:error]')).toContain(`> ${HAIKU[0]}`)
  expect(db.sqlite.prepare("SELECT status FROM runs ORDER BY rowid DESC").get()!['status']).toBe('failed') // prettier-ignore
  expect(await asked('Once more')).toContain(`> ${HAIKU[0]}`)
  await rebootWith({ goalPlace: fakeGoalPlace })
  expect(await asked('And now?')).not.toContain('A goal of this chat is over')

  const card = String(db.sqlite.prepare('SELECT message_id FROM goals WHERE id = ?').get(id)!['message_id']) // prettier-ignore
  const back = await post(`/api/rooms/${chat}/messages/${card}/rewind`, { mode: 'delete', scoreOnly: true }) // prettier-ignore
  expect(back.statusCode, back.body).toBe(200)
  const after = await asked('What was it?')
  expect(after).not.toContain('A goal of this chat is over')
  expect(after).not.toContain(HAIKU[0])
})

test('after a goal that wasn’t met, and one that was ended by the person, the chat’s agent knows it too', async () => {
  const first = await goal('Write the files.', { end: { kind: 'rounds', rounds: 1 } })
  await becomes(first, 'ended')
  const second = await goal('Never ends. [slow]')
  await vi.waitFor(async () => expect((await work(second)).now).toMatchObject({ runId: expect.any(String) }), { timeout: 15_000 }) // prettier-ignore
  expect(await work(second)).not.toHaveProperty('answer')
  await post(`/api/goals/${second}/end`)
  await becomes(second, 'ended')
  expect((await work(second)).answer).toBeNull()
  // Its program may still be ending.
  await vi.waitFor(() => expect(pidAlive(spawned.at(-1)!)).toBe(false), { timeout: 10_000 })
  await new Promise((resolve) => setTimeout(resolve, 300))
  const told = await asked('What is done?')
  const [one, two] = [told.indexOf('> Write the files.'), told.indexOf('> Never ends.')]
  expect(one).toBeGreaterThan(0)
  expect(two).toBeGreaterThan(one)
  expect(told.slice(one, two)).toMatch(/without being met, after 1 round.*\n> The one round is used up\.\n[^>]*\n> Put together\./) // prettier-ignore
  expect(told.slice(two)).toMatch(/without being met, after 1 round.*\n> You ended it\.\nThere was no answer\./) // prettier-ignore
})

test('Stop ends the program and nothing starts after it; what the person writes waits for “Go on”', async () => {
  const id = await goal('Never ends. [slow]')
  await vi.waitFor(() => expect(launches).toBe(1), { timeout: 10_000 })
  await vi.waitFor(async () => expect((await work(id)).now).toMatchObject({ agentId: 'atlas', runId: expect.any(String) }), { timeout: 10_000 }) // prettier-ignore
  // It is no turn of its own.
  const said = await say('Make them short.')
  expect(said.json()).toMatchObject({ routedTo: [] })
  expect((await work(id)).unread).toBe(1)
  const child = spawned.at(-1)!
  expect((await post(`/api/goals/${id}/stop`)).statusCode).toBe(200)
  await vi.waitFor(() => expect(pidAlive(child)).toBe(false), { timeout: 10_000 })
  await new Promise((resolve) => setTimeout(resolve, 300))
  expect([launches, (await get(id)).state, (await work(id)).now]).toEqual([1, 'paused', null])
  // Its room stays while it can go on.
  const { roomId } = (await work(id)).chat!
  const name = String(db.sqlite.prepare('SELECT name FROM rooms WHERE id = ?').get(roomId)!['name'])
  const gone = await request('DELETE', `/api/rooms/${roomId}`, { confirm: name })
  expect(gone.statusCode).toBe(409)

  expect((await post(`/api/goals/${id}/go-on`)).statusCode).toBe(200)
  await vi.waitFor(() => expect(calls().at(-1)?.prompt).toContain('> Make them short.'), { timeout: 10_000 }) // prettier-ignore
  await post(`/api/goals/${id}/end`)
  await becomes(id, 'ended')
  await vi.waitFor(async () => expect((await work(id)).now).toBeNull())
})

test('a server that went away in the middle offers “Go on”, and the same round goes on', async () => {
  const id = await goal('Never ends. [slow]')
  await vi.waitFor(() => expect(launches).toBe(1), { timeout: 10_000 })
  await rebootWith({ goalPlace: fakeGoalPlace })
  await becomes(id, 'paused')
  expect((await get(id)).paused).toMatchObject({ reason: 'restart' })
  const before = launches
  expect((await post(`/api/goals/${id}/go-on`)).statusCode).toBe(200)
  await vi.waitFor(() => expect(launches).toBeGreaterThan(before), { timeout: 15_000 })
  await becomes(id, 'running')
  expect((await get(id)).round).toBe(1)
  await post(`/api/goals/${id}/end`)
})

test('a draft may only read, and starts nothing', async () => {
  const id = await goal('files', {}, false)
  const { version } = await get(id)
  const drafted = await post(`/api/goals/${id}/draft`, { version })
  expect(drafted.statusCode, drafted.body).toBe(200)
  expect(GoalResponseSchema.parse(drafted.json()).goal).toMatchObject({
    state: 'filling',
    orders: { text: 'A clear goal.', doneWhen: [{ words: 'It is there.' }] },
  })
  expect(calls()).toHaveLength(1)
  const [call] = calls()
  expect(call!.args.join(' ')).not.toMatch(/acceptEdits|bypassPermissions/)
  expect(existsSync(join(dir, 'atlas', 'round-1.txt'))).toBe(false)
  // Without Git there is nothing to say of the place.
  const place = await request('GET', `/api/goals/${id}/place`)
  expect(GoalPlaceResponseSchema.parse(place.json())).toEqual({ notes: [], leftOut: [], leftOutMore: false, mayHoldKeys: [], stays: { first: [], places: 0, files: 0 }, git: { state: 'ready' }, lowDisk: null }) // prettier-ignore
})

test('“Try again” on an old reply starts no second program beside the goal, and says why', async () => {
  await say('Hello')
  const over = () => db.sqlite.prepare("SELECT message_id FROM message_runs WHERE state = 'completed'").get() // prettier-ignore
  await vi.waitFor(() => expect(over()).toBeDefined(), { timeout: 15_000 })
  const old = String(over()!['message_id'])
  const id = await goal('Write. [slow]')
  await vi.waitFor(async () => expect((await work(id)).now).toMatchObject({ runId: expect.any(String) }), { timeout: 15_000 }) // prettier-ignore
  await vi.waitFor(() => expect(launches).toBe(2))
  await post(`/api/rooms/${chat}/messages/${old}/retry`)
  const said = () => JSON.stringify(db.sqlite.prepare('SELECT parts FROM messages WHERE room_id = ?').all(chat)) // prettier-ignore
  await vi.waitFor(() => expect(said()).toContain('A goal is at work in this chat'), { timeout: 15_000 }) // prettier-ignore
  expect(launches).toBe(2)
  expect((await get(id)).state).toBe('running')
  await post(`/api/goals/${id}/end`)
  await becomes(id, 'ended')
})
