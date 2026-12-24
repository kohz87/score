import { afterEach, expect, test } from 'vitest'
import {
  holdsStrangers,
  noteStrangers,
  STRANGERS_SAID,
  strangersReached,
} from '../../src/domain/connector-sign-in/strangers.ts'
import { freezeRef, pinMessage, shareMessage } from '../../src/domain/exchanges/sharing.ts'
import { createTask, moveTask } from '../../src/domain/score-tasks/store.ts'
import { notesOf } from '../../src/domain/score-agents/memory.ts'
import { engineSuite, rows } from '../score/engine-helpers.ts'
import { withMemory } from '../score/memory-tools-helpers.ts'
import { wordWorld } from './stranger-helpers.ts'

// Findings 1 and 2 of the review of RT.R3-10, one way at a time: the builder read mail in its Direct chat, and the words go to
// the reviewer by this way alone.

engineSuite()
withMemory()

const [HERE, THERE] = ['direct-builder', 'direct-reviewer'] as const
const GO = [{ kind: 'text' as const, text: 'go' }]
type World = Awaited<ReturnType<typeof wordWorld>>
let open: World | undefined
afterEach(async () => {
  await open?.w.close()
  open = undefined
})

async function afterMail() {
  const it = await wordWorld()
  open = it
  await it.turn('builder', HERE, GO)
  await it.turn('reviewer', THERE, GO)
  await it.turn('builder', 'notes', GO)
  await it.turn('reviewer', 'notes', GO)
  noteStrangers(it.db.sqlite, { runId: it.runOf('builder', HERE)! })
  it.knownTo('builder', HERE).add('MAIL1x')
  return it
}
const reached = (it: World, chat: string) =>
  strangersReached(it.db.sqlite, { jobId: it.jobOf(chat) })
const remember = async (it: World, agent = 'reviewer', chat: string = THERE) =>
  (await it.call(agent, chat, 'remember', { text: 'a fact', about: 'work' })).text
const newTask = (it: World, over: object) =>
  it.db.tx(
    (sqlite) =>
      createTask(
        sqlite,
        { title: 'Task', createdBy: 'you', origin: 'person', assignee: 'builder', wanted: true, ...over }, // prettier-ignore
        it.now(),
      ).task,
  )
const begin = (it: World, id: string, chat: string) => {
  const work = { jobId: it.jobOf(chat), messageId: it.post(chat, GO) }
  it.db.tx((sqlite) => moveTask(sqlite, id, 'begin', it.now(), { work }))
}

test('nothing passed on: the other chat remembers, writes into Memory and leaves its notes unmarked', async () => {
  const it = await afterMail()
  expect(await remember(it)).toContain('Noted')
  for (const path of ['Memory/reviewer/n.md', 'Work/clean.md']) {
    const args = { path, body: 'a fact', expectedEtag: null }
    expect((await it.call('reviewer', THERE, 'knowledge.write', args)).state).toBe('ok')
  }
  const read = await it.call('reviewer', THERE, 'knowledge.read', { path: 'Work/clean.md' })
  expect(read.text).not.toContain(STRANGERS_SAID)
  expect(reached(it, THERE)).toBe(false)
})

test('the chat itself: neither remember nor a note under Memory, however its path is spelled', async () => {
  const it = await afterMail()
  expect(await remember(it, 'builder', HERE)).toContain('text of strangers')
  for (const path of ['Memory/builder/n.md', './Memory//builder/n.md', 'memory/n.md']) {
    const args = { path, body: 'MAIL1x', expectedEtag: null }
    const tagged = await it.call('builder', HERE, 'knowledge.tag', { path, add: ['mail1x'] })
    expect(tagged).toEqual({ state: 'error', text: expect.stringContaining('text of strangers') })
    const said = await it.call('builder', HERE, 'knowledge.write', args)
    expect([path, said.state, said.text]).toEqual([path, 'error', expect.stringContaining('text of strangers')]) // prettier-ignore
  }
  expect(JSON.stringify(await it.vault.tree())).not.toMatch(/memory/i)
  expect(notesOf(it.db.sqlite, 'builder')).toEqual([])
})

test('a task that waits for one with mail in its result', async () => {
  const it = await afterMail()
  const first = newTask(it, {})
  const second = newTask(it, { assignee: 'reviewer', dependsOn: [first.id] })
  begin(it, first.id, HERE)
  it.db.tx((sqlite) => moveTask(sqlite, first.id, 'finish', it.now(), { text: 'MAIL1x' }))
  it.db.tx((sqlite) => moveTask(sqlite, first.id, 'complete', it.now(), { author: 'you' }))
  expect(reached(it, THERE)).toBe(false)
  begin(it, second.id, THERE)
  expect(reached(it, THERE)).toBe(true)
  expect(await remember(it)).toContain('text of strangers')
})

test('a step of a plan that was written after the mail', async () => {
  const it = await afterMail()
  const message = it.post(HERE, [{ kind: 'text', text: 'Plan: MAIL1x' }], 'builder')
  const other = it.post(THERE, GO)
  const step = { origin: 'plan', assignee: 'reviewer' }
  const clean = newTask(it, { ...step, key: `plan:${other}:0` })
  const planned = newTask(it, { ...step, key: `plan:${message}:12` })
  expect(
    [clean, planned].map(({ id }) => holdsStrangers(it.db.sqlite, { kind: 'task', id })),
  ).toEqual([false, true])
})

test('a task the agent makes, a list that shows it, and a post in another room', async () => {
  const it = await afterMail()
  const args = { title: 'MAIL1x', assignee: 'reviewer' }
  expect(await it.call('builder', HERE, 'tasks.create', args)).toMatchObject({ state: 'ok' })
  expect((await it.call('reviewer', THERE, 'tasks.list', {})).text).toContain(STRANGERS_SAID)
  expect(reached(it, THERE)).toBe(true)

  await it.call('builder', HERE, 'rooms.post', { roomId: 'notes', text: 'MAIL1x' })
  expect(reached(it, 'notes')).toBe(true)
  expect(await remember(it, 'reviewer', 'notes')).toContain('text of strangers')
})

test('a summary of the chat, a shared message and a pinned one', async () => {
  const it = await afterMail()
  const ref = it.db.tx((sqlite) => freezeRef(sqlite, it.jobOf(HERE), it.now()))
  it.post(THERE, [...GO, ref])
  expect(reached(it, THERE)).toBe(true)

  const message = it.post(HERE, [{ kind: 'text', text: 'MAIL1x' }], 'builder')
  it.db.tx((sqlite) => shareMessage(sqlite, message, it.jobOf('team'), it.now()))
  expect(reached(it, 'team')).toBe(true)
})

test('a pinned message reaches every job of its room, and only from the next turn on', async () => {
  const it = await afterMail()
  // A second job in the room of the pin.
  it.db.sqlite.exec(
    `INSERT INTO jobs (id, room_id, title, session_scheme, created_at, updated_at)
     VALUES ('job_mail', 'notes', 'Mail', 'job', '2026-12-24T08:00:00.000Z', '2026-12-24T08:00:00.000Z')`,
  )
  const message = it.post('notes', [{ kind: 'text', text: 'MAIL1x' }], 'builder')
  it.db.sqlite.prepare("UPDATE messages SET job_id = 'job_mail' WHERE id = ?").run(message)
  noteStrangers(it.db.sqlite, { jobId: 'job_mail' })
  it.db.tx((sqlite) => pinMessage(sqlite, 'notes', message, it.now()))
  expect(reached(it, 'notes')).toBe(false)
  await it.turn('reviewer', 'notes', GO)
  expect(it.knownTo('reviewer', 'notes').size).toBe(1)
  expect(reached(it, 'notes')).toBe(true)
})

test('an ordinary note is allowed, stays marked when it is edited and then moved, and marks whoever finds it', async () => {
  const it = await afterMail()
  const args = { path: 'Work/a.md', body: 'About MAIL1x', expectedEtag: null }
  expect((await it.call('builder', HERE, 'knowledge.write', args)).state).toBe('ok')
  // The person writes under it, and then it goes elsewhere.
  const { body, etag } = await it.vault.readNote('Work/a.md')
  await it.vault.writeNote('Work/a.md', { body: `${body}\nseen`, etag })
  await it.vault.moveNote('Work/a.md', 'b.md', false)
  const [found, read] = [
    await it.call('reviewer', THERE, 'knowledge.search', { query: 'About' }),
    await it.call('builder', 'notes', 'knowledge.read', { path: 'b.md' }),
  ]
  for (const { text } of [found, read]) expect(text).toContain(STRANGERS_SAID)
  expect([reached(it, THERE), reached(it, 'notes')]).toEqual([true, true])
})

test('an agent of another engine in a reached chat: its open turn counts, over MCP too', async () => {
  const it = await afterMail()
  const write = (path: string) =>
    it.w.mcp('knowledge.write', { path, body: 'MAIL1x', expectedEtag: null })
  // No turn of it is open.
  expect((await write('Memory/builder/before.md')).state).toBe('ok')
  await it.turn('builder', HERE, GO)
  it.db.sqlite
    .prepare("UPDATE message_runs SET state = 'active' WHERE job_id = ?")
    .run(it.jobOf(HERE))
  expect(await write('Memory/builder/after.md')).toEqual({ state: 'error', text: expect.stringContaining('text of strangers') }) // prettier-ignore
  expect((await write('Work/theirs.md')).state).toBe('ok')
  expect(holdsStrangers(it.db.sqlite, { kind: 'note', id: 'Work/theirs.md' })).toBe(true)
})

test('a failed write marks nothing, and all empty notes stay clean', async () => {
  const it = await afterMail()
  await it.vault.writeNote('Work/theirs.md', { body: 'a fact', etag: null })
  const args = { path: 'Work/theirs.md', body: 'MAIL1x', expectedEtag: null }
  expect((await it.call('builder', HERE, 'knowledge.write', args)).state).toBe('error')
  expect(holdsStrangers(it.db.sqlite, { kind: 'note', id: 'Work/theirs.md' })).toBe(false)
  await it.call('builder', HERE, 'knowledge.write', { path: 'e.md', body: '', expectedEtag: null })
  await it.vault.writeNote('f.md', { body: '', etag: null })
  expect(rows(it.db, "SELECT id FROM stranger_words WHERE kind = 'note'")).toEqual([{ id: 'e.md' }])
})
