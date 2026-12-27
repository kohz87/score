import { randomUUID } from 'node:crypto'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { rowsOf } from '../score/join-helpers.ts'
import { filesIn, newNote, withNotes } from './note-helpers.ts'

// Second review of decision 238: every answer says when agents can't read a text any more, and the same key says “done” only when
// it is.

const key = () => randomUUID()
type World = Awaited<ReturnType<typeof withNotes>>
const setAccess = ({ score }: World, path: string, access: string) =>
  score.api('PUT', '/api/knowledge/access', { path, access })
const remove = async ({ phone, open }: World, path: string) =>
  (await phone.good('POST', '/notes/delete', { key: key(), path, etag: (await open(path)).etag }))
    .commit as string
/** Git's times are whole seconds: what happened in this one could be either. */
const aSecond = () => new Promise((done) => setTimeout(done, 1100))
/** Git can't record what somebody did outside, so Score refuses to change anything: 503, before a file is written. */
const whileGitIsLocked = async ({ root, put }: World, ask: () => Promise<{ status: number }>) => {
  put(`Outside ${key()}.md`, 'x\n')
  const lock = join(root, '.git/index.lock')
  writeFileSync(lock, '')
  expect((await ask()).status).toBe(503)
  rmSync(lock)
}

test('“Save as a new note” of an open note that was deleted stays open; of one that was hidden, hidden, and it is said', async () => {
  const world = await withNotes()
  const { score, phone, open } = world
  const copy = async (from?: string) => {
    const body = { key: key(), folder: '', title: 'Copy', text: 'x', from }
    const made = await phone.good('POST', '/notes', body)
    // The same key has the same answer.
    expect(await phone.good('POST', '/notes', body)).toEqual(made)
    return [(await open(made.id)).hidden, made.nowHidden]
  }
  await newNote(phone, 'Open')
  await remove(world, 'Open.md')
  expect(await copy('Open.md')).toEqual([false, false])
  // Opened again since; its text may be from the time when it was hidden.
  await newNote(phone, 'Was')
  await setAccess(world, 'Was.md', 'none')
  await setAccess(world, 'Was.md', 'edit')
  expect(await copy('Was.md')).toEqual([true, true])
  await remove(world, 'Was.md')
  expect(await copy('Was.md')).toEqual([true, true])
  // Nothing changes for one that is hidden.
  await newNote(phone, 'Is')
  await setAccess(world, 'Is.md', 'none')
  expect(await copy('Is.md')).toEqual([true, false])
  // Gone by another hand, never there, or from before Score wrote it down: nobody knows.
  expect(await copy('Never.md')).toEqual([true, true])
  await newNote(phone, 'Before')
  await remove(world, 'Before.md')
  score.server.db.sqlite.exec("UPDATE knowledge_rights_before SET until = '9999-01-01T00:00:00.000Z' WHERE fold = ''") // prettier-ignore
  expect(await copy('Before.md')).toEqual([true, true])
  expect(await copy()).toEqual([false, false])
})

test('a new note, a move, a return and a restore say when agents can’t read it any more, also to the same key again', async () => {
  const world = await withNotes()
  const { score, phone, open } = world
  const twice = async (way: string, body: object) => {
    const sent = { key: key(), ...body }
    const said = await phone.good('POST', way, sent)
    expect(await phone.good('POST', way, sent)).toEqual(said)
    return said.nowHidden as boolean
  }
  for (const title of ['Shut', 'Shut too', 'Open']) await newNote(phone, title, `${title} 1`)
  for (const path of ['Shut.md', 'Shut too.md']) {
    await setAccess(world, path, 'none')
    await remove(world, path)
  }
  expect(await twice('/notes', { folder: '', title: 'Shut', text: 'new' })).toBe(true)
  const { etag } = await open('Open.md')
  expect(await twice('/notes/move', { path: 'Open.md', etag, to: 'Shut too.md' })).toBe(true)
  expect(await twice('/notes', { folder: '', title: 'Free', text: 'new' })).toBe(false)
  // A text from the time when it was hidden, to a note that is open now.
  await setAccess(world, 'Free.md', 'none')
  const commit = await remove(world, 'Free.md')
  await setAccess(world, 'Free.md', 'edit').catch(() => undefined)
  score.server.db.sqlite.exec("DELETE FROM knowledge_rights WHERE path = 'Free.md'")
  expect(await twice('/notes/bring-back', { path: 'Free.md', commit })).toBe(true)
  await setAccess(world, 'Free.md', 'edit')
  const free = await open('Free.md')
  const { items } = await phone.good('GET', '/notes/versions?path=Free.md')
  expect(
    await twice('/notes/restore', {
      path: 'Free.md',
      etag: free.etag,
      commit: items.at(-1).commit,
    }),
  ).toBe(true)
  const web = await score.api('PUT', '/api/knowledge/notes/Web.md', { body: 'x', etag: null })
  expect(web).toMatchObject({ nowHidden: false })
})

test('after a 503 the same key does the work: a new note in a folder that Git ignores, though somebody took its name', async () => {
  const world = await withNotes()
  const { phone, put, root } = world
  put('.gitignore', 'Drafts/\n')
  mkdirSync(join(root, 'Drafts'))
  const mine = { key: key(), folder: 'Drafts', title: 'Idea', text: 'MINE' }
  await whileGitIsLocked(world, () => phone.ask('POST', '/notes', mine))
  put('Drafts/Idea.md', 'theirs\n')
  const { id } = await phone.good('POST', '/notes', mine)
  expect(filesIn(root)).toMatchObject({ 'Drafts/Idea.md': 'theirs\n', [id]: 'MINE' })
})

test('after a 503 the same key does the work: a new note whose very text stood there once', async () => {
  const world = await withNotes()
  const { phone, root } = world
  await newNote(phone, 'Untitled', '')
  await remove(world, 'Untitled.md')
  await aSecond()
  const mine = { key: key(), folder: '', title: '', text: '' }
  await whileGitIsLocked(world, () => phone.ask('POST', '/notes', mine))
  expect(await phone.good('POST', '/notes', mine)).toMatchObject({ id: 'Untitled.md' })
  expect(filesIn(root)['Untitled.md']).toBe('')
})

test('after a 503 the same key does the work, or says that it can’t: bring back, move, delete', async () => {
  const world = await withNotes()
  const { phone, put, root, open, acts, score } = world
  await newNote(phone, 'Back', 'mine')
  const back = { key: key(), path: 'Back.md', commit: await remove(world, 'Back.md') }
  await aSecond()
  await whileGitIsLocked(world, () => phone.ask('POST', '/notes/bring-back', back))
  put('Back.md', 'theirs\n')
  expect((await phone.ask('POST', '/notes/bring-back', back)).json.error.code).toBe('exists')
  rmSync(join(root, 'Back.md'))
  expect((await phone.ask('POST', '/notes/bring-back', { ...back, key: key() })).status).toBe(200)

  await newNote(phone, 'From', 'mine')
  const { etag } = await open('From.md')
  const move = { key: key(), path: 'From.md', etag, to: 'To.md' }
  await whileGitIsLocked(world, () => phone.ask('POST', '/notes/move', move))
  rmSync(join(root, 'From.md'))
  put('To.md', 'theirs\n')
  expect((await phone.ask('POST', '/notes/move', move)).status).toBe(404)

  // It went from there once; what stands there now is deleted, and that one's version is the answer.
  await newNote(phone, 'Gone', 'first')
  await remove(world, 'Gone.md')
  await newNote(phone, 'Gone', 'second')
  await aSecond()
  const gone = { key: key(), path: 'Gone.md', etag: (await open('Gone.md')).etag }
  await whileGitIsLocked(world, () => phone.ask('POST', '/notes/delete', gone))
  const { commit } = await phone.good('POST', '/notes/delete', gone)
  await phone.good('POST', '/notes/bring-back', { key: key(), path: 'Gone.md', commit })
  expect(await open('Gone.md')).toMatchObject({ text: 'second' })
  expect(rowsOf(score, 'SELECT * FROM phone_begun')).toEqual([])
  expect(acts().filter(([act]) => act === 'note_move')).toEqual([])
})

test('Score stops after the file, before the answer: the same key still says that agents can’t read it any more', async () => {
  const world = await withNotes()
  const { score, phone, open } = world
  const { sqlite } = score.server.db
  const stopped = async (way: string, body: object) => {
    const sent = { key: key(), ...body }
    sqlite.exec("CREATE TRIGGER no_acts BEFORE INSERT ON phone_acts BEGIN SELECT RAISE(ABORT, 'full'); END") // prettier-ignore
    expect((await phone.ask('POST', way, sent)).status).toBe(500)
    sqlite.exec('DROP TRIGGER no_acts')
    return (await phone.good('POST', way, sent)).nowHidden as boolean
  }
  for (const title of ['One', 'Two']) {
    await newNote(phone, title)
    await setAccess(world, `${title}.md`, 'none')
    await remove(world, `${title}.md`)
  }
  await newNote(phone, 'Open')
  const { etag } = await open('Open.md')
  expect(await stopped('/notes', { folder: '', title: 'One', text: 'new' })).toBe(true)
  expect(await stopped('/notes/move', { path: 'Open.md', etag, to: 'Two.md' })).toBe(true)
  expect(await stopped('/notes', { folder: '', title: 'Three', text: 'new' })).toBe(false)
  expect(await stopped('/notes', { folder: '', title: 'Four', text: 'x', from: 'One.md' })).toBe(false) // prettier-ignore
})
