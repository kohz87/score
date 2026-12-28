import { AppChatsSchema, goalCommand } from '@score/contract'
import { randomUUID } from 'node:crypto'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import { COMMANDS, parseMessage } from '../../src/domain/parse.ts'
import { PHONE_COMMANDS, refusedCommand } from '../../src/phone/api/commands.ts'
import { makeGoal } from '../../src/domain/goals/acts.ts'
import { defaultJobId } from '../../src/domain/job-sessions.ts'
import { insertRow } from '../db-helpers.ts'
import { addAgent, rowsOf } from '../score/join-helpers.ts'
import { linkPhone, withDoor } from './door-helpers.ts'

// What a phone starts with a message is over with that message (invariant A0-10).

test('every command that Score reads in a message has its line in the list, and only /model may come from a phone', () => {
  for (const { name } of COMMANDS) expect(Object.hasOwn(PHONE_COMMANDS, name), name).toBe(true)
  const free = Object.keys(PHONE_COMMANDS).filter((name) => PHONE_COMMANDS[name] === null)
  expect(free).toEqual(['model'])
  for (const [name, where] of Object.entries(PHONE_COMMANDS))
    if (where !== null)
      for (const text of [
        `/${name}`,
        `/${name} @helper x`,
        `  /${name}\nx`,
        `/model fake-large /${name} x`,
      ])
        // prettier-ignore
        expect(refusedCommand(text), text).toBe(`/${name} doesn’t work from the phone. ${where}`)
})
test('a word that nobody has listed is refused too, and a path or a slash in the text is no command', () => {
  for (const text of ['/brand-new thing', '/loop 5m x', '/Routine x', '/constructor', '/__proto__ x', '/é'])
    expect(refusedCommand(text), text).toMatch(/doesn’t work from the phone\. Use Score/) // prettier-ignore
  for (const text of ['', 'Hello', '/', '/ x', 'Look at /routine', '/home/me/a.txt is it', '/model fake-large Hello', '1/2'])
    expect(refusedCommand(text), text).toBeNull() // prettier-ignore
})
test('whatever is written: no message that Score reads as a command gets through, /model apart', () => {
  const word = fc.constantFrom(...COMMANDS.map(({ name }) => `/${name}`), '/new', '@helper', '@all', ' ', '\n', '\t', '\u00a0', '\u2003', '\\', '1h', 'fact', '--', '```') // prettier-ignore
  const text = fc.array(fc.oneof({ weight: 5, arbitrary: word }, fc.string({ maxLength: 3 })), { maxLength: 8 }).map((parts) => parts.join('')) // prettier-ignore
  let read = 0
  fc.assert(
    fc.property(text, (said) => {
      const { command } = parseMessage(said, ['helper'])
      if (command === null) return
      read += 1
      const kind = command.kind === 'invalid' ? command.command : command.kind
      if (kind !== 'model') expect(refusedCommand(said), JSON.stringify(said)).not.toBeNull()
      if (command.kind === 'model' && parseMessage(command.message, ['helper']).command)
        expect(refusedCommand(said), JSON.stringify(said)).not.toBeNull()
    }),
    { numRuns: 3000 },
  )
  expect(read).toBeGreaterThan(100)
})

test('whatever is written: no message that Score reads as a goal gets through, also behind a name', () => {
  const word = fc.constantFrom('/goal', '/goal', '@helper', '@all', '/model', 'x', ' ', ' ', '\n', 'Tidy') // prettier-ignore
  const text = fc.array(word, { maxLength: 8 }).map((parts) => parts.join(''))
  let read = 0
  fc.assert(
    fc.property(text, (said) => {
      if (goalCommand(said) === null) return
      read += 1
      expect(refusedCommand(said), JSON.stringify(said)).toMatch(
        /^\/goal doesn’t work from the phone/,
      )
    }),
    { numRuns: 3000 },
  )
  expect(read).toBeGreaterThan(100)
})

test('sent from a phone it does nothing at all, and says where to do it', async () => {
  const { score } = await withDoor()
  const phone = await linkPhone(score)
  await addAgent(score)
  const { items } = AppChatsSchema.parse(await phone.good('GET', '/chats'))
  const room = items.find(({ kind }) => kind === 'room')!
  const own = items.find(({ agentId }) => agentId === 'helper')!
  for (const chat of [room, own])
    for (const text of [
      '/routine @helper every 1h Look around',
      '/assign @helper Tidy up',
      '/remember @helper a fact',
      '/goal Tidy the list',
      '@helper /goal Tidy the list',
      '/anything',
    ]) {
      // prettier-ignore
      const { status, json } = await phone.ask('POST', `/chats/${chat.id}/messages`, { key: randomUUID(), text }) // prettier-ignore
      expect([status, json.error.code], text).toEqual([403, 'only_in_score'])
      expect(json.error.message).toMatch(/^\/\w+ doesn’t work from the phone\. .*\.$/)
    }
  expect(rowsOf(score, "SELECT 1 FROM messages WHERE parts LIKE '%Look around%' OR parts LIKE '%/anything%'")).toEqual([]) // prettier-ignore
  expect(rowsOf(score, "SELECT 1 FROM score_tasks WHERE title LIKE '%Tidy up%'")).toEqual([])
  expect(JSON.stringify(await score.api('GET', '/api/routines'))).not.toContain('Look around')
  phone.leave()
})

test('words from a phone reach the goal at work and start no turn; what others wrote doesn’t (decision 241)', async () => {
  const { score } = await withDoor()
  const phone = await linkPhone(score)
  await addAgent(score)
  const { items } = AppChatsSchema.parse(await phone.good('GET', '/chats'))
  const chat = items[0]!
  const { sqlite } = score.server.db
  const at = new Date().toISOString()
  insertRow(sqlite, 'messages', { id: 'goal-message', room_id: chat.id, author_kind: 'you', to: '[]', parts: '[]', refs: '[]', streaming: 0, created_at: at, updated_at: at }) // prettier-ignore
  makeGoal(sqlite, { id: 'goal', roomId: chat.id, jobId: defaultJobId(sqlite, chat.id)!, messageId: 'goal-message', agentId: 'helper', text: 'Tidy' }, at) // prettier-ignore
  sqlite.prepare("UPDATE goals SET state = 'paused', started_at = ?, paused_at = ?, pause_reason = 'you'").run(at, at) // prettier-ignore
  const send = (more: object) => phone.ask('POST', `/chats/${chat.id}/messages`, { key: randomUUID(), text: 'Shorter, please', ...more }) // prettier-ignore
  expect((await send({ shared: { text: 'Words of others' } })).json.error.message).toMatch(/only what you write yourself/) // prettier-ignore
  const runs = rowsOf(score, 'SELECT turn_id FROM message_runs')
  const sent = await send({})
  expect(sent.status, JSON.stringify(sent.json)).toBeLessThan(300)
  expect(rowsOf(score, 'SELECT text FROM goal_words')).toEqual([{ text: 'Shorter, please' }])
  expect(rowsOf(score, 'SELECT turn_id FROM message_runs')).toEqual(runs)
  phone.leave()
})
