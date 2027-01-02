import { AppChatsSchema, AppMessagesSchema, AppTaskDetailSchema } from '@score/contract'
import { randomUUID } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, expect, test } from 'vitest'
import { sendDrawn } from '../../src/phone/api/drawn.ts'
import { rowsOf, until } from '../score/join-helpers.ts'
import { addWorker } from '../score/tools-join-helpers.ts'
import { pngOf } from '../workspace/picture-heads.ts'
import { linkPhone, withDoor } from './door-helpers.ts'

// Decision 284: what a reply names as a picture, for the app. It gets places and numbers, and asks by the number.

const SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 9 9"><title>Monthly costs</title><path d="M0 0h9"/></svg>' // prettier-ignore
const PAGE =
  '<!doctype html><title>The way – übersicht</title><script>fetch("/api")</script><p>Words'
const undo: (() => void)[] = []
afterEach(() => undo.splice(0).forEach((run) => run()))

async function world() {
  const { score } = await withDoor()
  const phone = await linkPhone(score)
  const { id: agentId } = await addWorker(score)
  const folder = join(tmpdir(), 'score-workspaces', agentId)
  undo.push(
    () => phone.leave(),
    () => rmSync(folder, { recursive: true, force: true }),
  )
  const chats = AppChatsSchema.parse(await phone.good('GET', '/chats')).items
  const chatId = chats.find((chat) => chat.agentId === agentId)!.id
  const put = (name: string, bytes: string | Buffer) => {
    mkdirSync(dirname(join(folder, name)), { recursive: true })
    writeFileSync(join(folder, name), bytes)
  }
  return { score, phone, agentId, chatId, folder, put }
}
type World = Awaited<ReturnType<typeof world>>
function says({ score, agentId, chatId }: World, parts: object[], streaming = 0): string {
  const id = `m-${randomUUID()}`
  const at = new Date().toISOString()
  score.server.db.tx((sqlite) =>
    sqlite
      .prepare(
        `INSERT INTO messages (id, room_id, job_id, author_kind, author_agent_id, "to", parts, refs, streaming, created_at, updated_at)
         VALUES (?, ?, (SELECT id FROM jobs WHERE room_id = ?), 'agent', ?, '[]', ?, '[]', ?, ?, ?)`,
      )
      .run(id, chatId, chatId, agentId, JSON.stringify(parts), streaming, at, at),
  )
  return id
}
const text = (words: string) => ({ kind: 'text', text: words })
const messageOf = async ({ phone, chatId }: World, id: string) => {
  const { items } = AppMessagesSchema.parse(await phone.good('GET', `/chats/${chatId}/messages`))
  return items.find((message) => message.id === id)!
}
const at = ({ chatId }: World, id: string, n: number | string) =>
  `/chats/${chatId}/messages/${id}/drawn/${n}`

test('a reply comes with the places of what it names, and each comes by its number', async () => {
  const here = await world()
  const png = pngOf(30, 20)
  here.put('chart.svg', SVG)
  here.put('out/page.html', PAGE)
  here.put('my shot.png', png)
  const first = 'Here 😀 ![Costs](chart.svg)\n\n![the page](out/page.html)'
  const id = says(here, [
    text(first),
    text('And ![a shot](my shot.png) or ![x](https://a.example/b.png)'),
  ])
  const { parts } = await messageOf(here, id)
  const [one, two] = parts.flatMap((part) => (part.kind === 'text' ? [part] : []))
  expect(one!.drawn).toEqual([
    { n: 0, from: 8, to: 27, words: 'Costs', kind: 'drawing' },
    { n: 1, from: 29, to: 55, words: 'the page', kind: 'page' },
  ])
  expect(one!.text.slice(8, 27)).toBe('![Costs](chart.svg)')
  expect(two!.drawn).toMatchObject([
    { n: 2, words: 'a shot', kind: 'picture' },
    { n: 3, kind: 'picture', why: expect.stringContaining('nothing from other addresses') },
  ])
  const expected = [
    ['drawing', 'Monthly costs', 'image/svg+xml; charset=utf-8', Buffer.from(SVG)],
    ['page', 'The way – übersicht', 'text/html; charset=utf-8', Buffer.from(PAGE)],
    ['picture', 'a shot', 'image/png', png],
  ] as const
  for (const [n, [kind, title, type, bytes]] of expected.entries()) {
    const { status, headers, bytes: got } = await here.phone.ask('GET', at(here, id, n))
    expect([status, headers['x-score-kind'], decodeURIComponent(String(headers['x-score-title'])), headers['content-type']]).toEqual([200, kind, title, type]) // prettier-ignore
    expect(got.equals(bytes)).toBe(true)
    expect(headers).toMatchObject({
      'cache-control': 'no-store',
      'content-length': String(bytes.length),
      'x-content-type-options': 'nosniff',
      'content-disposition': 'attachment',
      'content-security-policy': expect.stringContaining('sandbox'),
    })
  }
  const elsewhere = await here.phone.ask('GET', at(here, id, 3))
  expect([elsewhere.status, elsewhere.json.error.code]).toEqual([409, 'only_in_score'])
})

test('no other number, chat or message, nothing of a reply that is being written, and nothing of the person’s', async () => {
  const here = await world()
  here.put('a.png', pngOf(3, 2))
  const id = says(here, [text('![x](a.png)')])
  const other = AppChatsSchema.parse(await here.phone.good('GET', '/chats')).items.find((chat) => chat.id !== here.chatId)!.id // prettier-ignore
  for (const path of [
    at(here, id, 1),
    at(here, 'nothing', 0),
    `/chats/${other}/messages/${id}/drawn/0`,
    `/chats/none/messages/${id}/drawn/0`,
  ])
    expect((await here.phone.ask('GET', path)).status, path).toBe(404)
  for (const n of ['-1', '100', 'a.png', '..%2Fa.png', '0x1'])
    expect((await here.phone.ask('GET', at(here, id, n))).status, n).toBe(400)
  const writing = says(here, [text('![x](a.png)')], 1)
  expect((await messageOf(here, writing)).parts[0]).not.toHaveProperty('drawn')
  const early = await here.phone.ask('GET', at(here, writing, 0))
  expect([early.status, early.json.error.code]).toEqual([409, 'conflict'])
  const { id: own } = await here.phone.good('POST', `/chats/${here.chatId}/messages`, { key: randomUUID(), text: '![x](a.png)' }) // prettier-ignore
  expect((await messageOf(here, own)).parts[0]).not.toHaveProperty('drawn')
  expect((await here.phone.ask('GET', at(here, own, 0))).status).toBe(404)
  const strange = says(here, [{ ...text('![x](a.png)'), strangers: true }])
  expect((await here.phone.ask('GET', at(here, strange, 0))).status).toBe(404)
})

test('what the web refuses is refused here in the same words, and a key in a file stays in Score', async () => {
  const here = await world()
  const outside = join(here.folder, '..', `${here.agentId}-outside`)
  mkdirSync(outside, { recursive: true })
  undo.push(() => rmSync(outside, { recursive: true, force: true }))
  writeFileSync(join(outside, 'x.svg'), SVG)
  here.put('.hidden/a.svg', SVG)
  here.put('words.svg', 'words')
  here.put('large.png', Buffer.concat([pngOf(30, 20), Buffer.alloc(10 * 1024 * 1024)]))
  here.put('long.html', '<html>' + 'x'.repeat(1024 * 1024))
  here.put('key.html', `<html>API_KEY=sk-${'aB3'.repeat(16)}</html>`)
  symlinkSync(join(outside, 'x.svg'), join(here.folder, 'away.svg'))
  const tries: [string, number, string][] = [
    ['gone.svg', 404, 'not_found'],
    [`../${here.agentId}-outside/x.svg`, 409, 'only_in_score'],
    [join(outside, 'x.svg'), 409, 'only_in_score'],
    ['away.svg', 409, 'only_in_score'],
    ['.hidden/a.svg', 409, 'only_in_score'],
    ['words.svg', 415, 'unsupported'],
    ['notes.txt', 415, 'unsupported'],
    ['large.png', 413, 'payload_too_large'],
    ['long.html', 413, 'payload_too_large'],
    ['key.html', 409, 'only_in_score'],
  ]
  here.put('notes.txt', 'words')
  const id = says(here, [text(tries.map(([name]) => `![x](${name})`).join('\n'))])
  for (const [n, [name, status, code]] of tries.entries()) {
    const { json, ...answer } = await here.phone.ask('GET', at(here, id, n))
    expect([name, answer.status, json.error.code]).toEqual([name, status, code])
    expect(json.error.message).toMatch(/^[A-Z].*\.$/)
    expect(json.error.message).not.toContain(here.folder)
  }
})

test('the result of a task has them too, by the task, and not of another result', async () => {
  const here = await world()
  here.put('chart.svg', SVG)
  const { id } = await here.phone.good('POST', '/tasks', { key: randomUUID(), title: 'Draw', agentId: here.agentId, start: 'now' }) // prettier-ignore
  const ended = "SELECT 1 FROM score_tasks WHERE id = ? AND status IN ('review', 'blocked', 'done')"
  await until(() => rowsOf(here.score, ended, id).length > 0)
  const before = AppTaskDetailSchema.parse(await here.phone.good('GET', `/tasks/${id}`)).result!
  here.score.server.db.tx((sqlite) =>
    sqlite
      .prepare('UPDATE messages SET parts = ? WHERE id = ?')
      .run(JSON.stringify([text('![Costs](chart.svg)')]), before.id),
  )
  const { result } = AppTaskDetailSchema.parse(await here.phone.good('GET', `/tasks/${id}`))
  expect(result!.parts[0]).toMatchObject({ drawn: [{ n: 0, kind: 'drawing' }] })
  const good = await here.phone.ask('GET', `/tasks/${id}/drawn/0?message=${result!.id}`)
  expect([good.status, good.bytes.toString()]).toEqual([200, SVG])
  const old = await here.phone.ask('GET', `/tasks/${id}/drawn/0?message=other`)
  expect([old.status, old.json.error.code]).toEqual([409, 'changed'])
  expect((await here.phone.ask('GET', `/tasks/${id}/drawn/1`)).status).toBe(404)
}, 60_000)

test('four are read at a time, and the next may come when one of them is sent', async () => {
  const message = {
    ...{ id: 'm', streaming: false, author: { kind: 'agent', agentId: 'a', name: 'a' } },
    parts: [text('![x](a.png)')],
  } as never
  const readNamed = () => new Promise<never>(() => {})
  const ask = () => {
    const raw = new EventEmitter()
    const answer = sendDrawn({ readNamed }, message, 0, { raw } as never)
    return { raw, busy: Promise.race([answer.then(() => false, () => true), Promise.resolve().then(() => new Promise<false>((done) => setImmediate(done, false)))]) } // prettier-ignore
  }
  const four = [ask(), ask(), ask(), ask()]
  expect(await Promise.all(four.map(({ busy }) => busy))).toEqual([false, false, false, false])
  expect(await ask().busy).toBe(true)
  four[0]!.raw.emit('close')
  const next = ask()
  expect(await next.busy).toBe(false)
  for (const { raw } of [...four.slice(1), next]) raw.emit('close')
})

test('a phone that is gone before it is answered takes no place', async () => {
  const message = {
    ...{ id: 'm', streaming: false, author: { kind: 'agent', agentId: 'a', name: 'a' } },
    parts: [text('![x](a.png)')],
  } as never
  let read = 0
  const readNamed = () => {
    read++
    return Promise.reject(new Error('read'))
  }
  // It never says that it closed: it did before.
  const raw = Object.assign(new EventEmitter(), { destroyed: true })
  const gone = { raw, hijack: () => gone }
  for (let n = 0; n < 10; n++) await sendDrawn({ readNamed }, message, 0, gone as never)
  expect(read).toBe(0)
  const here = { raw: new EventEmitter() }
  await expect(sendDrawn({ readNamed }, message, 0, here as never)).rejects.toThrow('read')
  here.raw.emit('close')
})
