import { AppMemorySchema, type AppMemory, type AppNotes } from '@score/contract'
import { randomUUID } from 'node:crypto'
import { expect, test } from 'vitest'
import { outsideFact } from '../../src/phone/api/memory.ts'
import { rowsOf, until } from '../score/join-helpers.ts'
import { addWorker } from '../score/tools-join-helpers.ts'
import { open, withNotes } from './note-helpers.ts'

// What an agent remembers, at the door (decision 238).

const key = () => randomUUID()
/** Nobody sees it. */
const ZERO_WIDTH = String.fromCharCode(0x200b)
async function world() {
  const all = await withNotes()
  const { score, phone } = all
  const { id, chat } = await addWorker(score)
  const learn = (text: string) =>
    score.api<{ path: string }>('POST', `/api/agents/${id}/memory-folder/facts`, { text })
  const memory = () => phone.good<AppMemory>('GET', `/memory/${id}`)
  return { ...all, id, chat, learn, memory }
}

test('what it remembers, line by line, with how it got there', async () => {
  const { score, phone, id, chat, learn, memory, put, file } = await world()
  const { path } = await learn('The hosting bill goes to Dana')
  put(path, `${file(path)}* Written by hand\n`)
  // Learned in a chat: its version names the run, and the run its chat.
  await learn('Friday evenings are quiet')
  await phone.good('POST', `/chats/${chat.roomId}/messages`, { key: key(), text: 'Hello' })
  const runs = () => rowsOf(score, 'SELECT run_id FROM message_runs WHERE room_id = ?', chat.roomId)
  await until(() => runs().length > 0)
  const { sqlite } = score.server.db
  const newest = sqlite.prepare('SELECT max(id) AS id FROM memory_versions').get()!['id']
  sqlite.prepare("UPDATE memory_versions SET run_id = ?, author = ? WHERE id = ?").run(runs()[0]!['run_id']!, `agent:${id}`, newest!) // prettier-ignore
  const before = await memory()
  expect(AppMemorySchema.parse(before)).toEqual(before)
  expect(before).toMatchObject({ state: 'ready', kept: 'score', git: 'no' })
  expect(before.facts.map(({ text, from }) => [text, from.words, from.chatId])).toEqual([
    ['The hosting bill goes to Dana', 'You wrote this', null],
    ['Written by hand', 'Written outside of Score', null],
    ['Friday evenings are quiet', 'Learned from a chat', chat.roomId],
  ])
  const all = await phone.good<AppNotes>('GET', '/notes')
  expect(all.memory.find(({ agentId }) => agentId === id)).toEqual({ agentId: id, count: 3 })
  expect(all.notes.filter((note) => note.path.startsWith('Memory/'))).toEqual([])
  // As a note it can be read, not written, tagged, moved or deleted.
  const note = await open(phone, path)
  expect(note).toMatchObject({ readOnly: 'memory', hidden: false })
  const asks: [string, object][] = [
    ['save', { path, etag: note.etag, changes: [{ from: 0, to: 0, insert: 'x' }] }],
    ['tag', { path, add: ['x'] }],
    ['move', { key: key(), path, etag: note.etag, to: 'Shared.md' }],
    ['move', { key: key(), path: 'Welcome.md', etag: (await open(phone, 'Welcome.md')).etag, to: `Memory/${id}/In.md` }], // prettier-ignore
    ['delete', { key: key(), path, etag: note.etag }],
    ['restore', { key: key(), path, etag: note.etag, commit: '00000001' }],
    ['bring-back', { key: key(), path, commit: '00000001' }],
  ]
  for (const [way, body] of asks) {
    const { status, json } = await phone.ask('POST', `/notes/${way}`, body)
    expect([way, status, json.error.code]).toEqual([way, 409, 'read_only'])
  }
})

test('one line is corrected, and only that line changes; a key is refused', async () => {
  const { phone, id, learn, memory, file, acts } = await world()
  const { path } = await learn('The bill goes to Dana')
  await learn('Mails are short')
  const [first] = (await memory()).facts
  const was = file(path)
  const ask = { key: key(), path, line: first!.line, etag: first!.etag, text: 'The bill goes to Robin' } // prettier-ignore
  const correct = (body: object) => phone.ask('POST', `/memory/${id}/correct`, body)
  const done = await correct(ask)
  expect(done.status).toBe(200)
  expect(await correct(ask)).toMatchObject({ json: done.json })
  expect(file(path)).toBe(was.replace('Dana', 'Robin'))
  expect((await memory()).facts[0]).toMatchObject({ text: 'The bill goes to Robin', etag: done.json.etag }) // prettier-ignore
  expect((await correct({ ...ask, key: key() })).json).toMatchObject({ error: { code: 'changed' }, etag: done.json.etag }) // prettier-ignore
  const line = (await memory()).facts[0]!.line
  const now = { ...ask, line, etag: done.json.etag }
  const secret = `sk-ant-api03-${'a1B2'.repeat(20)}`
  expect((await correct({ ...now, key: key(), text: `Use ${secret}` })).json.error.message).toBe('Keys and passwords are not kept in memory.') // prettier-ignore
  expect((await correct({ ...now, key: key(), text: ZERO_WIDTH })).status).toBe(400)
  expect((await correct({ ...now, key: key(), line: 'f'.repeat(32) })).status).toBe(404)
  expect((await phone.ask('POST', '/memory/lead/correct', { ...now, key: key() })).status).toBeGreaterThan(400) // prettier-ignore
  expect(file(path)).toBe(was.replace('Dana', 'Robin'))
  // Devices says that it was corrected, never what it says.
  expect(acts()).toEqual([['fact_correct', id, null]])
})

test('forgotten is gone from the note, its versions and the search, and once is enough', async () => {
  const { score, phone, id, learn, memory, file, acts } = await world()
  const { path } = await learn('The zebra lives in Bern')
  await learn('Mails are short')
  const [first] = (await memory()).facts
  const ask = { key: key(), path, line: first!.line }
  const forget = (body: object) => phone.ask('POST', `/memory/${id}/forget`, body)
  expect((await phone.ask('POST', '/memory/designer/forget', ask)).status).toBeGreaterThan(400)
  expect((await memory()).facts).toHaveLength(2)
  expect((await forget(ask)).status).toBe(204)
  expect((await forget(ask)).status).toBe(204)
  expect((await forget({ ...ask, key: key() })).status).toBe(204)
  expect((await memory()).facts.map(({ text }) => text)).toEqual(['Mails are short'])
  expect(file(path)).not.toContain('zebra')
  expect(rowsOf(score, "SELECT 1 FROM memory_versions WHERE text LIKE '%zebra%'")).toEqual([])
  await until(async () => (await phone.good('GET', '/notes/search?q=zebra')).count === 0)
  expect(acts()).toEqual([['fact_forget', id, null]])
})

test('what Hermes keeps is only read, and nobody is found for a name that nobody has', async () => {
  const { score, phone } = await withNotes()
  score.server.db.sqlite.exec("UPDATE agent_profiles SET engine = 'hermes' WHERE id = 'lead'")
  // This Score has no Hermes to ask: that is said, and never "remembers nothing".
  expect(await phone.good('GET', '/memory/lead')).toEqual({ kept: 'outside', state: 'away', facts: [], git: 'no' }) // prettier-ignore
  const all = await phone.good<AppNotes>('GET', '/notes')
  expect(all.memory.map(({ agentId }) => agentId)).not.toContain('lead')
  const item = {
    id: 'e'.repeat(64),
    text: 'Releases go out on Fridays.',
    source: '',
    at: '2026-12-01T00:00:00.000Z',
  }
  const facts = [outsideFact(item)]
  const answer = { kept: 'outside', state: 'ready', facts, git: 'no' }
  expect(AppMemorySchema.parse(answer)).toEqual(answer)
  const { path, line, etag } = facts[0]!
  for (const [way, more] of [
    ['correct', { etag, text: 'New' }],
    ['forget', {}],
  ] as const) {
    const { status, json } = await phone.ask('POST', `/memory/lead/${way}`, { key: key(), path, line, ...more }) // prettier-ignore
    expect([status, json.error.code]).toEqual([409, 'only_in_score'])
  }
  expect((await phone.ask('GET', '/memory/nobody-here')).status).toBe(404)
})
