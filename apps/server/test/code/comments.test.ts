import fs from 'node:fs'
import { expect, test } from 'vitest'
import { retryReply } from '../../src/domain/message-runs.ts'
import { insertRow } from '../db-helpers.ts'
import { commentPlace } from './comment-helpers.ts'
import { AGENT, code, NOW, PROJECT, TWIN } from './helpers.ts'

const FILE = 'src/feed.ts'
const LINES = ['open()', 'for (;;) {', 'read(1)', '}', 'close()']
const HERE = { path: FILE, line: 3, lineText: 'read(1)' }

test('a comment goes to the agent, and its answer stands under the line after the file changed above it', async () => {
  const h = commentPlace()
  h.file(FILE, LINES.join('\n'))
  const sent = await h.add(AGENT, { ...HERE, text: 'Read more at once?', sendTo: 'builder' })
  expect(sent).toMatchObject({ place: 'here', line: 3, by: { name: 'You' }, answerTo: null })
  expect(sent.sent).toMatchObject({ agentId: 'builder', messageId: `code-comment:${sent.id}` })
  expect(h.count.kicks).toBe(1)

  // The agent's own folder isn't named, and it is a turn like any other.
  const [turn] = h.turns()
  expect(turn).toMatchObject({ agent_id: 'builder', hop: 0, state: 'pending' })
  expect(turn!.input).toBe(
    'Comment on `src/feed.ts`, line 3. The line:\n\n```\nread(1)\n```\n\nRead more at once?',
  )
  expect(h.messages()[0]!.parts).toEqual([{ kind: 'text', text: turn!.input }])

  const going = await h.start()
  h.file(FILE, ['// new', '// and new', ...LINES].join('\n'))
  await h.settle()
  h.events.length = 0
  await h.finish(going, 'Yes, 64 at a time.')
  await h.settle()
  const [question, answer] = await h.comments(AGENT, FILE)
  expect(question).toMatchObject({ id: sent.id, place: 'moved', line: 5 })
  expect(answer).toMatchObject({
    ...{ answerTo: sent.id, place: 'moved', line: 5, text: 'Yes, 64 at a time.' },
    ...{ by: { kind: 'agent', id: 'builder' }, resolvedAt: null },
    sent: { agentId: 'builder', roomId: sent.sent!.roomId, messageId: going.messageId },
  })
  // Ids and refs only, for each ref of the folder.
  const told = h.events.filter(({ type }) => type === 'line-comment.upserted')
  expect(told).toEqual(
    [AGENT, TWIN].map((folder) => ({ type: 'line-comment.upserted', folder, id: answer!.id })),
  )
  expect(h.at.errors).toEqual([])
})

test('a note stays with the person until they send it, once, with the place the line has by then', async () => {
  const h = commentPlace()
  h.file(FILE, LINES.join('\n'))
  const note = await h.add(AGENT, HERE)
  expect(note.sent).toBeNull()
  expect(h.messages()).toEqual([])
  h.file(FILE, ['// new', ...LINES].join('\n'))
  const url = `${code(TWIN)}/comments/${note.id}`
  const sent = await h.ok('PATCH', url, { sendTo: 'builder' })
  expect(sent).toMatchObject({ folder: TWIN, sent: { agentId: 'builder' }, line: 4 })
  expect(h.turns()[0]!.input).toContain('line 4. The line:')
  expect((await h.send('PATCH', url, { sendTo: 'builder' })).statusCode).toBe(409)
  expect(h.messages()).toHaveLength(1)

  const answered = await h.answer('Because.')
  const [, answer] = await h.comments(AGENT)
  expect(answer!.sent!.messageId).toBe(answered.messageId)
  // An answer isn't the person's to send on.
  const theirs = `${code(AGENT)}/comments/${answer!.id}`
  expect((await h.send('PATCH', theirs, { sendTo: 'builder' })).statusCode).toBe(409)
})

test('a line that went is named so, also to the agent', async () => {
  const h = commentPlace()
  h.file(FILE, LINES.join('\n'))
  const note = await h.add(AGENT, HERE)
  h.file(FILE, 'open()\n')
  expect(await h.comments(AGENT)).toMatchObject([{ place: 'gone', line: 3, lineText: 'read(1)' }])
  await h.ok('PATCH', `${code(AGENT)}/comments/${note.id}`, { sendTo: 'builder' })
  expect(h.turns()[0]!.input).toContain('The line isn’t in the file any more. It was line 3:')
  fs.rmSync(`${h.at.own}/${FILE}`)
  expect(await h.comments(AGENT)).toMatchObject([{ place: 'gone', line: 3 }])
})

test('done and not done: the first time counts, and nothing is told twice', async () => {
  const h = commentPlace()
  h.file(FILE, LINES.join('\n'))
  const note = await h.add(AGENT, HERE)
  const url = `${code(AGENT)}/comments/${note.id}`
  await h.settle()
  h.events.length = 0
  const done = await h.ok<{ resolvedAt: string }>('PATCH', url, { resolved: true })
  expect(done.resolvedAt).not.toBeNull()
  expect(await h.ok('PATCH', url, { resolved: true })).toEqual(done)
  await h.settle()
  expect(h.events).toHaveLength(2)
  expect(await h.ok('PATCH', url, { resolved: false })).toMatchObject({ resolvedAt: null })
})

test('it isn’t sent to who can’t have it, and then nothing of it is stored', async () => {
  const h = commentPlace()
  h.file(FILE, LINES.join('\n'))
  const { sqlite } = h.at.db
  const refused = async (body: object, status: number) => {
    const all = { ...HERE, text: 'x', sendTo: 'builder', ...body }
    const response = await h.send('POST', `${code(AGENT)}/comments`, all)
    expect(response.statusCode, JSON.stringify(body)).toBe(status)
    expect(await h.comments(AGENT)).toEqual([])
    expect(h.messages()).toEqual([])
  }
  await refused({ sendTo: 'designer' }, 409) // Works elsewhere.
  await refused({ sendTo: 'nobody' }, 400)
  await refused({ lineText: 'read(2)' }, 409)
  await refused({ line: 9 }, 409)
  await refused({ path: '../outside/x' }, 400)
  await refused({ path: 'id_rsa' }, 403)
  await refused({ path: 'none.ts' }, 404)
  h.offReasons.set('builder', 'This agent is switched off.')
  await refused({}, 409)
  h.offReasons.clear()
  // Archived: found out in the transaction itself.
  insertRow(sqlite, 'rooms', {
    ...{ id: 'd', name: 'd', kind: 'direct', lead_agent_id: 'builder', members: '["builder"]' },
    ...{ created_at: NOW, updated_at: NOW, archived: 1 },
  })
  await refused({}, 409)
  sqlite.exec("UPDATE rooms SET archived = 0 WHERE id = 'd'")
  insertRow(sqlite, 'agent_lifecycle', {
    ...{ agent_id: 'builder', incarnation_id: crypto.randomUUID(), state: 'removed' },
  })
  await refused({}, 400)
})

test('for a project any of its agents can be asked, and the message says where the folder is', async () => {
  const h = commentPlace()
  insertRow(h.at.db.sqlite, 'workspace_agents', { workspace_id: 'site', agent_id: 'designer' })
  fs.writeFileSync(`${h.at.site}/a.css`, 'body {}\n')
  const line = { path: 'a.css', line: 1, lineText: 'body {}', text: 'x' }
  await h.add(PROJECT, { ...line, sendTo: 'designer' })
  expect(h.turns()[0]!.input).toContain(
    `Comment on \`a.css\`, line 1 in the folder \`${h.at.site}\`.`,
  )
  const other = await h.send('POST', `${code(PROJECT)}/comments`, { ...line, sendTo: 'builder' })
  expect(other.statusCode).toBe(409)
})

test('no answer for a run that failed, one for the Retry, and a long one is cut', async () => {
  const h = commentPlace()
  h.file(FILE, LINES.join('\n'))
  await h.add(AGENT, { ...HERE, sendTo: 'builder' })
  const first = await h.start()
  await h.finish(first, 'Half an ans', 'failed')
  await h.settle()
  expect(await h.comments(AGENT)).toHaveLength(1)
  const room = h.messages()[0]!.roomId
  const now = new Date().toISOString()
  h.at.db.tx((sqlite) => retryReply(sqlite, room, first.messageId, 'again', now))
  // The letter at the cut takes two places: it stays whole or goes whole.
  await h.answer(`${'a'.repeat(1998)}😀${'b'.repeat(100)}`)
  const [, answer] = await h.comments(AGENT)
  expect(answer!.text).toBe(`${'a'.repeat(1998)}…`)
})

test('an answer that is addressed to Score only is no comment', async () => {
  const h = commentPlace()
  h.file(FILE, LINES.join('\n'))
  await h.add(AGENT, { ...HERE, sendTo: 'builder' })
  await h.answer('```score-action\n{"action":"none"}\n```')
  expect(await h.comments(AGENT)).toHaveLength(1)
})

test('comments stay when their chat goes', async () => {
  const h = commentPlace()
  h.file(FILE, LINES.join('\n'))
  await h.add(AGENT, { ...HERE, sendTo: 'builder' })
  await h.answer('Because.')
  const before = await h.comments(AGENT)
  expect(before).toHaveLength(2)
  h.at.db.sqlite.exec(
    `PRAGMA foreign_keys = OFF; DELETE FROM message_runs; DELETE FROM messages; DELETE FROM rooms;
     PRAGMA foreign_keys = ON`,
  )
  await h.restart()
  await h.settle()
  expect(await h.comments(AGENT)).toEqual(before)
})

test('every route needs a paired browser', async () => {
  const h = commentPlace()
  const base = code(AGENT)
  const routes = [
    ['GET', `${base}/presence`],
    ['GET', `${base}/comments`],
    ['POST', `${base}/comments`],
    ['PATCH', `${base}/comments/x`],
    ['GET', `${base}/reviews`],
    ['POST', `${base}/reviews`],
  ] as const
  for (const [method, url] of routes) {
    const body = method === 'GET' ? undefined : {}
    const bare = await h.at.app.inject({ method, url, ...(body && { payload: body }) })
    expect(bare.statusCode, `${method} ${url}`).toBe(401)
    const paired = await h.send(method, url, body)
    expect(paired.statusCode, `${method} ${url}`).not.toBe(401)
    expect(paired.headers['cache-control']).toBe('no-store')
  }
})
