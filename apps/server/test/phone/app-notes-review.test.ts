import { AppNotesSchema, type AppMemory, type AppNote, type AppNotes } from '@score/contract'
import { randomUUID } from 'node:crypto'
import { existsSync, utimesSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { rowsOf, type Joined } from '../score/join-helpers.ts'
import { addWorker } from '../score/tools-join-helpers.ts'
import { filesIn, newNote, withNotes } from './note-helpers.ts'

// What the review of decision 238 found, asked at the door of a whole Score as it was found there.

const key = () => randomUUID()
const q = (path: string) => encodeURIComponent(path)
const LINE = String.fromCharCode(0x2028)

type World = Awaited<ReturnType<typeof withNotes>>
const texts = async ({ phone }: World, path: string): Promise<string[]> => {
  const { items } = await phone.good('GET', `/notes/versions?path=${q(path)}`)
  const all: string[] = []
  for (const { commit } of items)
    all.push((await phone.good('GET', `/notes/version?path=${q(path)}&commit=${commit}`)).text)
  return all
}
/** The database refuses the line in Devices, as if Score had stopped right after the file. */
const refuseOnce = async (score: Joined, ask: () => Promise<{ status: number }>) => {
  const { sqlite } = score.server.db
  sqlite.exec(
    "CREATE TRIGGER no_acts BEFORE INSERT ON phone_acts BEGIN SELECT RAISE(ABORT, 'full'); END",
  )
  expect((await ask()).status).toBe(500)
  sqlite.exec('DROP TRIGGER no_acts')
}

test('a hidden text comes back hidden, and “Keep both” makes no open copy of it', async () => {
  const { score, phone, open } = await withNotes()
  const path = await newNote(phone, 'Pay', 'SECRET old pay')
  await score.api('PUT', '/api/knowledge/access', { path, access: 'none' })
  const { commit } = await phone.good('POST', '/notes/delete', { key: key(), path, etag: (await open(path)).etag }) // prettier-ignore
  await newNote(phone, 'Pay', 'new')
  await phone.good('POST', '/notes/delete', { key: key(), path, etag: (await open(path)).etag })
  await phone.good('POST', '/notes/bring-back', { key: key(), path, commit })
  expect(await open(path)).toMatchObject({ text: 'SECRET old pay', hidden: true })
  const copy = async (from?: string) => {
    const body = {
      key: key(),
      folder: '',
      title: 'Pay, from this phone',
      text: 'SECRET old pay',
      from,
    }
    return open((await phone.good('POST', '/notes', body)).id)
  }
  expect((await copy(path)).hidden).toBe(true)
  // Deleted meanwhile, or never there: nobody can say, so it is hidden. A text of nobody's note is as the switch says.
  expect((await copy('Gone.md')).hidden).toBe(true)
  expect((await copy('Welcome.md')).hidden).toBe(false)
  expect((await copy()).hidden).toBe(false)
})

test('“Use mine” leaves the other text under Older versions, on the web and on the phone', async () => {
  const world = await withNotes()
  const { score, phone, open } = world
  const at = '/api/knowledge/notes/Both.md'
  const web = async (body: string) => {
    const { etag } = existsSync(join(world.root, 'Both.md'))
      ? await open('Both.md')
      : { etag: null }
    await score.api('PUT', at, { body, etag })
  }
  const mine = async (insert: string) => {
    const { etag, text } = await open('Both.md')
    await phone.good('POST', '/notes/save', { path: 'Both.md', etag, changes: [{ from: 0, to: text.length, insert }] }) // prettier-ignore
  }
  await web('first')
  await web('THEIRS typed on the web')
  await mine('MINE')
  await web('the web again')
  expect(await texts(world, 'Both.md')).toEqual([
    'the web again',
    'MINE',
    'THEIRS typed on the web',
  ])
})

test('a memory corrected on the phone keeps what the web wrote a moment ago', async () => {
  const { score, phone } = await withNotes()
  const { id } = await addWorker(score)
  const { path } = await score.api<{ path: string }>('POST', `/api/agents/${id}/memory-folder/facts`, { text: 'THEIRS' }) // prettier-ignore
  const memory = () => phone.good<AppMemory>('GET', `/memory/${id}`)
  const correct = async (text: string) => {
    const [{ line, etag }] = (await memory()).facts as [AppMemory['facts'][number]]
    await phone.good('POST', `/memory/${id}/correct`, { key: key(), path, line, etag, text })
  }
  await correct('MINE')
  await correct('MINE again')
  const kept = () => rowsOf(score, 'SELECT text FROM memory_versions WHERE path = ? ORDER BY id', path).map((row) => /- (.*)/.exec(String(row['text']))![1]) // prettier-ignore
  expect(kept()).toEqual(['THEIRS', 'MINE again'])
  await score.api('POST', `/api/agents/${id}/memory-folder/facts`, { text: 'second' })
  expect(kept()).toHaveLength(3)
})

test('a note of odd signs opens and is saved without holding up Score', async () => {
  const { phone, put, open } = await withNotes()
  put('Odd.md', '![](data:'.repeat(28_000))
  const from = performance.now()
  const { etag, text } = await open('Odd.md')
  expect(text).toHaveLength(252_000)
  await phone.good('POST', '/notes/save', { path: 'Odd.md', etag, changes: [{ from: 0, to: 0, insert: 'x' }] }) // prettier-ignore
  // It was 25 seconds.
  expect(performance.now() - from).toBeLessThan(5000)
})

test('forgotten is gone, whatever ends its line; and an odd file is refused instead', async () => {
  const { score, phone, put, file } = await withNotes()
  const { id } = await addWorker(score)
  const { path } = await score.api<{ path: string }>('POST', `/api/agents/${id}/memory-folder/facts`, { text: 'Mails are short' }) // prettier-ignore
  put(path, `${file(path)}- wine cellar${LINE}- code 4711\n- old\rmac\n`)
  const facts = async () => (await phone.good<AppMemory>('GET', `/memory/${id}`)).facts
  for (const words of ['code 4711', 'old', 'mac']) {
    const line = (await facts()).find(({ text }) => text === words)!.line
    expect(
      (await phone.ask('POST', `/memory/${id}/forget`, { key: key(), path, line })).status,
    ).toBe(204)
    expect((await facts()).map(({ text }) => text)).not.toContain(words)
    expect(file(path)).not.toContain(words)
  }
  expect((await facts()).map(({ text }) => text)).toEqual(['Mails are short', 'wine cellar'])
  const bytes = Buffer.concat([Buffer.from(file(path)), Buffer.from('- caf\xe9\n', 'latin1')])
  put(path, bytes)
  const [{ line }] = (await facts()) as [AppMemory['facts'][number]]
  const { status, json } = await phone.ask('POST', `/memory/${id}/forget`, {
    key: key(),
    path,
    line,
  })
  expect([status, json.error.code]).toEqual([409, 'read_only'])
  expect(file(path)).toBe(bytes.toString())
})

test('summaries of chats are not changed through the door, however their place is written', async () => {
  const { score, phone, put, file } = await withNotes()
  const { id } = await addWorker(score)
  const { path } = await score.api<{ path: string }>('POST', `/api/agents/${id}/memory-folder/facts`, { text: 'One' }) // prettier-ignore
  const folder = path.split('/').slice(0, 2).join('/')
  put(`${folder}/Chat summaries/One.md`, '- said\n')
  const { facts } = await phone.good<AppMemory>('GET', `/memory/${id}`)
  for (const place of ['Chat summaries', './Chat summaries', '/Chat summaries', 'chat summaries']) {
    const body = { key: key(), path: `${folder}/${place}/One.md`, line: facts[0]!.line }
    expect((await phone.ask('POST', `/memory/${id}/forget`, body)).status, place).toBe(409)
    const correct = { ...body, key: key(), etag: facts[0]!.etag, text: 'x' }
    expect((await phone.ask('POST', `/memory/${id}/correct`, correct)).status, place).toBe(409)
  }
  expect(file(`${folder}/Chat summaries/One.md`)).toBe('- said\n')
})

test('the same key never makes a second note, moves twice or loses the way back', async () => {
  const { score, phone, root, open, file, acts } = await withNotes()
  const made = { key: key(), folder: '', title: 'Idea', text: 'mine' }
  const make = () => phone.ask('POST', '/notes', made)
  await refuseOnce(score, make)
  // Somebody writes in it before the phone asks again.
  await score.api('PUT', '/api/knowledge/notes/Idea.md', { body: 'mine, and more', etag: (await open('Idea.md')).etag }) // prettier-ignore
  expect((await make()).json).toEqual({ id: 'Idea.md', nowHidden: false })
  expect((await make()).json).toEqual({ id: 'Idea.md', nowHidden: false })
  expect(Object.keys(filesIn(root)).filter((path) => path.startsWith('Idea'))).toEqual(['Idea.md'])
  expect(file('Idea.md')).toBe('mine, and more')
  expect((await phone.ask('POST', '/notes', { ...made, text: 'other' })).json.error.code).toBe(
    'key_used',
  )
  const long = { ...made, key: key(), text: 'a'.repeat(64_001) }
  expect((await phone.ask('POST', '/notes', long)).status).toBe(400)

  const { etag } = await open('Idea.md')
  const move = () =>
    phone.ask('POST', '/notes/move', { key: sent, path: 'Idea.md', etag, to: 'Work/Plan.md' })
  let sent = key()
  await refuseOnce(score, move)
  expect(await move()).toMatchObject({ status: 200, json: { path: 'Work/Plan.md', etag } })

  sent = key()
  const remove = () => phone.ask('POST', '/notes/delete', { key: sent, path: 'Work/Plan.md', etag })
  await refuseOnce(score, remove)
  const gone = await remove()
  expect(gone.status).toBe(200)
  const back = { key: key(), path: 'Work/Plan.md', commit: gone.json.commit }
  await refuseOnce(score, () => phone.ask('POST', '/notes/bring-back', back))
  expect(await phone.ask('POST', '/notes/bring-back', back)).toMatchObject({
    status: 200,
    json: { etag },
  })
  expect(acts().map(([act]) => act)).toEqual(['note_new', 'note_move', 'note_delete', 'note_back'])
  expect(rowsOf(score, 'SELECT * FROM phone_begun')).toEqual([])
})

test('a key that began beside somebody else’s note of that name still makes its own', async () => {
  const { score, phone, open } = await withNotes()
  const made = { key: key(), folder: '', title: 'Idea', text: 'mine' }
  const { sqlite } = score.server.db
  // Score stopped after it wrote down where it begins, before the file; then somebody took the name.
  await refuseOnce(score, () => phone.ask('POST', '/notes', made))
  const { etag } = await open('Idea.md')
  await phone.good('POST', '/notes/move', { key: key(), path: 'Idea.md', etag, to: 'Kept.md' })
  expect((await phone.ask('POST', '/notes', made)).json).toEqual({
    id: 'Idea.md',
    nowHidden: false,
  })
  const other = { ...made, key: key(), title: 'Second' }
  await refuseOnce(score, () => phone.ask('POST', '/notes', other))
  sqlite.prepare("UPDATE phone_begun SET place = 'open Welcome.md'").run()
  expect((await phone.ask('POST', '/notes', other)).json).toEqual({
    id: 'Second 2.md',
    nowHidden: false,
  })
})

test('one odd path or date is left out, and every list still answers', async () => {
  const { score, phone, put, root, open } = await withNotes()
  const deep = `${Array.from({ length: 6 }, () => 'f'.repeat(200)).join('/')}/Deep.md`
  put(deep, 'zebra, see [[Welcome]]\n')
  put('Late.md', 'zebra late\n')
  utimesSync(join(root, 'Late.md'), 9e11, 9e11)
  put('Linking.md', 'zebra [[Deep]]\n')
  await score.api('POST', '/api/knowledge/rebuild', {}).catch(() => undefined)
  await expect.poll(async () => (await phone.good('GET', '/notes/search?q=zebra')).items.length).toBe(2) // prettier-ignore
  const all = await phone.good<AppNotes>('GET', '/notes')
  expect(AppNotesSchema.parse(all)).toEqual(all)
  expect(all.notes.map(({ path }) => path)).toEqual(expect.arrayContaining(['Welcome.md', 'Late.md', 'Linking.md'])) // prettier-ignore
  expect([all.notes.some(({ path }) => path === deep), all.more]).toEqual([false, true])
  const welcome: AppNote = await open('Welcome.md')
  expect(welcome.linkedFrom.map(({ path }) => path)).not.toContain(deep)
  expect((await open('Linking.md')).links).toEqual([{ target: 'Deep', path: null }])
  await score.api('DELETE', `/api/knowledge/notes/${deep}`)
  expect((await phone.good('GET', '/notes/deleted')).items).toEqual([])
})
