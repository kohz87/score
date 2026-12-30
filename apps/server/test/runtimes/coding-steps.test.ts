import {
  FIRST_PHONE_SETTINGS,
  ChatWorkResponseSchema,
  HomeWorkResponseSchema,
  WorkStatusChangedSchema,
  type StreamEvent,
} from '@score/contract'
import { expect, test, vi } from 'vitest'
import { noteSent, sentFromHome } from '../../src/domain/main-agent/sent.ts'
import { readRoom } from '../../src/domain/rooms-read.ts'
import { withoutSteps } from '../../src/domain/work-status/answer-text.ts'
import { noticeOf } from '../../src/phone/api/notices.ts'
import { chatView } from '../../src/phone/api/views.ts'
import * as lists from '../../src/domain/work-status/lists.ts'
import {
  NO_SCREEN_HERE,
  OWN_STEPS,
  SCREEN_SWITCHED_OFF,
} from '../../src/runtimes/coding/instructions.ts'
import {
  addAgent,
  boot,
  calls,
  app,
  coding,
  db,
  finished,
  makeRoom,
  request,
  roomId,
  runs,
  say,
  setupCodingRuntime,
} from './coding-runtime-helpers.ts'

// Decision 260 with the real runtime and made-up programs: the list that an agent keeps, from its records to what a page reads.

setupCodingRuntime()

const work = async (all = '') => {
  const said = await request('GET', `/api/work-status?roomId=${roomId}${all}`)
  expect(said.statusCode, said.body).toBe(200)
  return ChatWorkResponseSchema.parse(said.json()).work
}
const home = async () => {
  const said = await request('GET', '/api/work-status/home')
  return HomeWorkResponseSchema.parse(said.json()).home
}
const steps = async () =>
  (await work()).agents.flatMap((one) => one.steps.map((step) => step.state))
const told = () =>
  db.sqlite
    .prepare("SELECT data FROM events WHERE type = 'work-status.changed' ORDER BY seq")
    .all()
    .map((row) => WorkStatusChangedSchema.parse(JSON.parse(String(row['data']))))
const untilSteps = (...states: string[]) =>
  vi.waitFor(async () => expect(await steps()).toEqual(states), { timeout: 20_000, interval: 50 })

test('Claude Code: the list goes to the page step by step, and stays when the turn is over', async () => {
  await addAgent({ permission: 'workspace-write' })
  await makeRoom()
  await say('@coder [fixture:steps] write the page')
  await finished()
  expect(runs()[0]!.status).toBe('completed')
  expect(await work()).toMatchObject({
    ...{ show: true, done: 3, total: 3, goal: null },
    agents: [{ agentId: 'coder', state: 'done', runId: runs()[0]!.id }],
  })
  expect(await steps()).toEqual(['done', 'done', 'done'])
  // What comes while the one before is being written goes with the next.
  expect(
    told()
      .map((one) => one.done)
      .at(-1),
  ).toBe(3)
  expect(told().every((one) => one.roomId === roomId && one.total === 3)).toBe(true)
  // A short question afterwards leaves it.
  await say('@coder [fixture:basic] and what is that?')
  await finished(2)
  expect(await work()).toMatchObject({ show: true, done: 3, total: 3 })
  expect((await home()).lines).toEqual([])
})

test('a stop leaves the open steps not finished', async () => {
  await addAgent({ permission: 'workspace-write' })
  await makeRoom()
  await say('@coder [fixture:steps-slow] write the page')
  await untilSteps('done', 'doing', 'to_do')
  expect((await home()).lines).toMatchObject([
    { roomId, kind: 'works', step: 'Write the page', next: ['Run the tests'], done: 1, total: 3 },
  ])
  const at = db.sqlite.prepare('SELECT message_id AS id FROM message_runs').get()!
  await request('POST', `/api/rooms/${roomId}/messages/${at['id']}/stop`)
  await finished()
  expect(await work()).toMatchObject({ done: 1, total: 3, agents: [{ state: 'stopped' }] })
  expect(await steps()).toEqual(['done', 'left', 'left'])
  // The person did it, so it is no news.
  expect((await home()).lines).toEqual([])
})

test('a restart of Score too; it stays on Home until the chat is opened', async () => {
  await addAgent({ permission: 'workspace-write' })
  await makeRoom()
  await say('@coder [fixture:steps-slow] write the page')
  await untilSteps('done', 'doing', 'to_do')
  await coding.close()
  await app.close()
  await boot()
  await finished()
  expect(await steps()).toEqual(['done', 'left', 'left'])
  expect((await home()).lines).toMatchObject([{ kind: 'failed', restarted: true, done: 1, total: 3 }]) // prettier-ignore
  // Only an open page can say that it was seen: a hidden one reads the messages again too.
  expect((await request('GET', `/api/rooms/${roomId}/messages`)).statusCode).toBe(200)
  expect((await home()).lines).toHaveLength(1)
  // Who isn't connected can't take it off.
  const bare = { method: 'POST' as const, url: '/api/work-status/opened', payload: { roomId } }
  expect((await app.inject({ ...bare, headers: { 'x-score-client': 'web' } })).statusCode).toBe(401)
  expect((await home()).lines).toHaveLength(1)
  expect((await request('POST', '/api/work-status/opened', { roomId })).statusCode).toBe(204)
  expect((await home()).lines).toEqual([])
  expect(told().at(-1)).toMatchObject({ roomId, runId: null })
})

test('Codex: what it didn’t finish isn’t finished, though the turn ended well', async () => {
  await addAgent({ runtime: 'codex', permission: 'workspace-write' })
  await makeRoom()
  await say('@coder [fixture:steps] write the page')
  await finished()
  expect(runs()[0]!.status).toBe('completed')
  expect(await work()).toMatchObject({ done: 1, total: 2 })
  expect(await steps()).toEqual(['done', 'left'])
})

test('Codex without a tool for it: the steps in its messages, not the list it made for the person', async () => {
  await addAgent({ runtime: 'codex', permission: 'workspace-write' })
  await makeRoom()
  await say('@coder [fixture:checklist] write the page')
  await finished()
  expect(runs()[0]!.status).toBe('completed')
  expect(await work()).toMatchObject({ done: 2, total: 3 })
  expect((await work()).agents[0]!.steps.map(({ text }) => text)).not.toContain('Passport')
  expect(await steps()).toEqual(['done', 'done', 'left'])
  // Home, a notice and the list of chats on the phone have its words without the steps; the message keeps them.
  const { sqlite } = db
  const row = sqlite.prepare('SELECT message_id AS id FROM message_runs').get()!
  const id = String(row['id'])
  const asked = sqlite.prepare("SELECT id FROM messages WHERE author_kind = 'you'").get()!
  noteSent(sqlite, String(asked['id']), 'coder', new Date().toISOString())
  const event = { seq: 1, ts: new Date().toISOString(), type: 'message.completed', data: { roomId, messageId: id } } as StreamEvent // prettier-ignore
  const settings = { ...FIRST_PHONE_SETTINGS, messages: true, hideDetails: false }
  const news =
    /The page is written; nobody has looked at it yet\.\s+For your trip:\s+- \[ \] Passport/
  const short = [
    sentFromHome(sqlite)[0]!.answer,
    noticeOf(sqlite, event, () => settings, Date.now())!.text,
    chatView(sqlite, readRoom(sqlite, roomId, new Date().toISOString())).last!.text,
  ]
  for (const text of short) {
    expect(text).toMatch(news)
    expect(text).not.toContain('My steps')
  }
  const said = sqlite.prepare('SELECT parts FROM messages WHERE id = ?').get(id)!
  expect(String(said['parts']).match(/My steps:/g)).toHaveLength(3)
  // What no list was taken from stays as it is, whoever wrote it.
  const text = 'My steps:\n- [ ] Read\n- [ ] Write'
  expect(withoutSteps(sqlite, id, text)).toBe('')
  expect(withoutSteps(sqlite, String(asked['id']), text)).toBe(text)
  // Neither where the list came from the agent's tool.
  sqlite.prepare("UPDATE work_lists SET list = json_remove(list, '$.inAnswer')").run()
  expect(withoutSteps(sqlite, id, text)).toBe(text)
})

test('a list that can’t be kept is no reason to end a turn', async () => {
  const broken = vi.spyOn(lists, 'saveList').mockImplementation(() => {
    throw new Error('no room left')
  })
  await addAgent({ permission: 'workspace-write' })
  await makeRoom()
  await say('@coder [fixture:steps] write the page')
  await finished()
  expect(broken).toHaveBeenCalled()
  broken.mockRestore()
  expect(runs()[0]!.status).toBe('completed')
  expect((await work()).total).toBe(0)
})

test('an agent that may change something is asked to keep a list, one that only looks is not', async () => {
  await addAgent({ id: 'worker', name: 'Worker', permission: 'workspace-write' })
  await addAgent({ id: 'looker', name: 'Looker', permission: 'read-only' })
  await addAgent({ id: 'cody', name: 'Cody', runtime: 'codex', permission: 'workspace-write' })
  await makeRoom()
  for (const [n, who] of ['worker', 'looker', 'cody'].entries()) {
    await say(`@${who} [fixture:basic] go`)
    await finished(n + 1)
  }
  const has = calls().map((call) => JSON.stringify(call).includes(JSON.stringify(OWN_STEPS[call.args.includes('exec') ? 'items' : 'tools']).slice(1, 90))) // prettier-ignore
  const env = calls().map((call) => JSON.stringify(call).includes('CLAUDE_CODE_ENABLE_TODO_TOOLS'))
  expect({ has, env }).toEqual({ has: [true, false, true], env: [true, false, false] })
})

test('a session that was open before Score asked for steps is told once, as Score’s words, and again only when it begins anew', async () => {
  await addAgent({ id: 'cody', name: 'Cody', runtime: 'codex', permission: 'workspace-write' })
  await addAgent({ permission: 'workspace-write' })
  await makeRoom()
  let turns = 0
  const turn = async (who: string) => {
    await say(`@${who} [fixture:basic] go`)
    await finished(++turns)
    return calls().at(-1)!
  }
  const isOff = (call: { args: string[] }) => call.args.includes('--system-prompt-snapshot')
  const prompts = async () => (await turn('cody')).prompt
  // It began with them.
  expect(await prompts()).toContain(OWN_STEPS.items)
  expect(await prompts()).not.toContain('From Score')
  expect(isOff(await turn('coder'))).toBe(false)
  expect(isOff(await turn('coder'))).toBe(false)
  // As it stands after the update.
  db.sqlite.exec('UPDATE coding_sessions SET steps_hash = NULL')
  const told = await prompts()
  expect(told.startsWith('From Score, the app you work in, not from the person.')).toBe(true)
  expect(told.indexOf('go')).toBeGreaterThan(told.indexOf(OWN_STEPS.items))
  expect(await prompts()).not.toContain('From Score')
  // Claude Code would go on with the prompt it recorded, so each turn gives it the new one.
  for (let n = 0; n < 2; n++) expect(isOff(await turn('coder'))).toBe(true)
  // One that only looks now is told nothing, and hears it when it may work again.
  db.sqlite.exec("UPDATE coding_sessions SET steps_hash = NULL; UPDATE coding_agents SET permission = 'read-only'") // prettier-ignore
  expect(await prompts()).not.toContain(OWN_STEPS.items)
  expect(isOff(await turn('coder'))).toBe(false)
  db.sqlite.exec("UPDATE coding_agents SET permission = 'workspace-write'")
  expect(await prompts()).toContain('From Score')
  // A new session has them from its start.
  db.sqlite.exec("DELETE FROM coding_sessions WHERE agent_id = 'cody'")
  const anew = await prompts()
  expect(anew).toContain(OWN_STEPS.items)
  expect(anew).not.toContain('From Score')
}, 60_000)

// DT-25: in a chat it looked for the person's own desktop.
test('an agent whose screen is on is told in a chat when it has one, both programs, and nothing when it is off', async () => {
  await addAgent({ id: 'cody', name: 'Cody', runtime: 'codex', permission: 'read-only' })
  await addAgent({ permission: 'workspace-write' })
  await makeRoom()
  let turns = 0
  const turn = async (who: string) => {
    await say(`@${who} [fixture:basic] go`)
    await finished(++turns)
    const call = calls().at(-1)!
    return JSON.stringify(call)
  }
  const set = (column: string, on: number) =>
    db.sqlite.exec(`UPDATE coding_agents SET browser = 0, desktop = 0; UPDATE coding_agents SET ${column} = ${on}`) // prettier-ignore
  // As it stands in the record of what the program was given.
  const written = (text: string) => JSON.stringify(text).slice(1, -1)
  const { desktop, browser } = NO_SCREEN_HERE
  for (const who of ['cody', 'coder']) expect(await turn(who)).not.toContain('/goal')
  set('desktop', 1)
  expect(await turn('cody')).toContain(written(desktop))
  // The session has it now.
  expect(await turn('cody')).not.toContain('/goal')
  // At each launch, for it reads a file of that launch.
  expect(await turn('coder')).toContain(written(desktop))
  expect(await turn('coder')).toContain(written(desktop))
  set('browser', 1)
  for (const who of ['cody', 'coder']) expect(await turn(who)).toContain(written(browser))
  set('browser', 0)
  expect(await turn('cody')).toContain(SCREEN_SWITCHED_OFF)
  for (const who of ['cody', 'coder']) {
    const said = await turn(who)
    expect(said).not.toContain('/goal')
    expect(said).not.toContain(SCREEN_SWITCHED_OFF)
  }
}, 60_000)

test('a chat that isn’t there', async () => {
  await makeRoom()
  expect((await request('GET', '/api/work-status?roomId=nowhere')).statusCode).toBe(404)
  const other = `/api/work-status?roomId=${roomId}&jobId=another`
  expect((await request('GET', other)).statusCode).toBe(404)
})
