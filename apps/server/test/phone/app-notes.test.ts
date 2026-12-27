import {
  APP_NOTE_MAX,
  APP_PICTURE_SIGN,
  AppNotesSchema,
  type AppNote,
  type AppNotes,
} from '@score/contract'
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, expect, test } from 'vitest'
import { gitOut } from '../knowledge/helpers.ts'
import { until } from '../score/join-helpers.ts'
import { filesIn, newNote, ODD, PNG, withNotes } from './note-helpers.ts'
import { endStreams, listen } from './stream-helpers.ts'

// Knowledge at the door (decision 238), asked by a linked phone of a whole Score.

afterEach(endStreams)
const key = () => randomUUID()
const q = (path: string) => encodeURIComponent(path)

test('all notes, their folders and tags, files by their name, and one with everything about it', async () => {
  const { score, phone, put, open } = await withNotes()
  put('Files/offer.csv', 'made up')
  put('Work/Secret.md', '---\ntags: [work, plan]\ncolour: red\nweight: 2\n---\n# The secret\nSee [[Welcome]] and [[Nowhere]].\n') // prettier-ignore
  await open('Work/Secret.md')
  await score.api('PUT', '/api/knowledge/access', { path: 'Work/Secret.md', access: 'none' })
  // The file is found by the next look at the folder.
  const look = () => phone.good<AppNotes>('GET', '/notes')
  await expect.poll(async () => (await look()).files.length).toBe(1)
  const all = await look()
  expect(AppNotesSchema.parse(all)).toEqual(all)
  expect(all.folders).toEqual(expect.arrayContaining(['Projects', 'Work']))
  expect(all.folders.filter((folder) => folder.startsWith('Memory'))).toEqual([])
  expect(all.notes[0]).toMatchObject({ path: 'Work/Secret.md', title: 'The secret', tags: ['work', 'plan'], hidden: true }) // prettier-ignore
  expect(all.notes.find(({ path }) => path === 'Welcome.md')).toMatchObject({ hidden: false })
  expect(all.tags).toContainEqual({ tag: 'work', count: 1 })
  expect(all.files.map(({ path }) => path)).toEqual(['Files/offer.csv'])
  expect(all.more).toBe(false)

  const secret = await open('Work/Secret.md')
  expect(secret).toMatchObject({
    ...{ title: 'The secret', titleFrom: 'heading', properties: 2, tags: ['work', 'plan'] },
    text: '# The secret\nSee [[Welcome]] and [[Nowhere]].\n',
    links: [
      { target: 'Welcome', path: 'Welcome.md' },
      { target: 'Nowhere', path: null },
    ],
    ...{ readOnly: null, hidden: true, mainAgentReads: false, pictures: [] },
  })
  const welcome = await open('Welcome.md')
  expect(welcome).toMatchObject({ titleFrom: 'properties', hidden: false })
  expect(welcome.linkedFrom[0]).toMatchObject({ path: 'Work/Secret.md', title: 'The secret', line: 'See [[Welcome]] and [[Nowhere]].' }) // prettier-ignore
  put('Plain.md', 'no heading')
  expect(await open('Plain.md')).toMatchObject({ title: 'Plain', titleFrom: 'name' })
  for (const path of ['../score.db', '/etc/passwd', '.git/config', 'Files/offer.csv', 'None.md'])
    expect((await phone.ask('GET', `/notes/one?path=${q(path)}`)).status, path).toBeGreaterThan(399)
})

test('a search says where it was found, also in a text with links, and how many there are', async () => {
  const { phone, put, open } = await withNotes()
  for (let n = 0; n < 60; n += 1) {
    put(`Many/${n}.md`, `---\ntags: [heap]\n---\nThe [[zebra]] number ${n}\n`)
    await open(`Many/${n}.md`)
  }
  const found = await phone.good('GET', '/notes/search?q=zebr')
  expect(found.count).toBe(60)
  expect(found.items).toHaveLength(50)
  expect(found.items[0].line).toEqual(expect.arrayContaining([{ text: 'zebra', hit: true }]))
  expect(found.items[0].line.map(({ text }: { text: string }) => text).join('')).toContain('[[zebra]]') // prettier-ignore
  const tagged = await phone.good('GET', `/notes/search?q=${q('#heap')}`)
  expect([tagged.count, tagged.items[0].line]).toEqual([60, []])
  expect(await phone.good('GET', '/notes/search?q=')).toEqual({ items: [], count: 0 })
  expect(await phone.good('GET', `/notes/search?q=${q('" OR (* NEAR')}`)).toMatchObject({ count: expect.any(Number) }) // prettier-ignore
})

test('what is typed reaches the file and nothing else changes; who has an older text is told the newer etag', async () => {
  const { phone, put, open, file, acts } = await withNotes()
  const raw = '---\ntitle: "T"  # kept\n---\r\n# One\r\n\r\n- [ ] milk\r\nlast'
  put('List.md', raw)
  const first = await open('List.md')
  const at = first.text.indexOf('[ ]') + 1
  const save = (etag: string, changes: object[]) => phone.ask('POST', '/notes/save', { path: 'List.md', etag, changes }) // prettier-ignore
  const saved = await save(first.etag, [{ from: at, to: at + 1, insert: 'x' }])
  expect(saved).toMatchObject({ status: 200, json: { history: 'committed' } })
  expect(file('List.md')).toBe(raw.replace('[ ]', '[x]'))
  const late = await save(first.etag, [{ from: 0, to: 0, insert: 'lost?' }])
  expect(late).toMatchObject({ status: 409, json: { error: { code: 'changed' }, etag: saved.json.etag } }) // prettier-ignore
  expect(file('List.md')).toBe(raw.replace('[ ]', '[x]'))
  expect(await open('List.md')).toMatchObject({ etag: saved.json.etag })
  // The second save of the same minutes is no second line in Devices.
  const newest = await save(saved.json.etag, [{ from: 0, to: 0, insert: 'A' }])
  expect(newest.status).toBe(200)
  expect(acts()).toEqual([['note_save', null, 'List.md']])
  for (const changes of [
    [],
    [{ from: 5, to: 4, insert: '' }],
    [{ from: 0, to: 9999, insert: '' }],
    [
      { from: 3, to: 5, insert: '' },
      { from: 4, to: 6, insert: '' },
    ],
    [{ from: 0, to: 0, insert: 'a'.repeat(64_001) }],
  ])
    expect((await save(newest.json.etag, changes)).status).toBe(400)
})

test('a picture: brought, put into the text, shown, and gone with its sign', async () => {
  const { phone, put, open, file } = await withNotes()
  put('Trip.md', '# Trip\n\nBefore.\nAfter.\n')
  const { id: picture } = await phone.good('POST', '/files?name=Harbour%20%5B1%5D.png&type=image/png', PNG) // prettier-ignore
  const before = await open('Trip.md')
  const from = before.text.indexOf('After')
  const insert = `${APP_PICTURE_SIGN}\n\n`
  await phone.good('POST', '/notes/save', { path: 'Trip.md', etag: before.etag, changes: [{ from, to: from, insert, picture }] }) // prettier-ignore
  // As the web's editor writes it.
  expect(file('Trip.md')).toBe(`# Trip\n\nBefore.\n![Harbour 1](data:image/png;base64,${PNG.toString('base64')})\n\nAfter.\n`) // prettier-ignore
  const now = await open('Trip.md')
  expect(now.text).toBe(`# Trip\n\nBefore.\n${insert}After.\n`)
  expect(now.pictures).toEqual([{ at: from, n: 0, alt: 'Harbour 1', type: 'image/png', bytes: PNG.length }]) // prettier-ignore
  const place = (etag: string, n: number) => `/notes/picture?path=Trip.md&etag=${etag}&n=${n}`
  const got = await phone.ask('GET', place(now.etag, 0))
  expect([got.status, got.headers['content-type'], got.bytes]).toEqual([200, 'image/png', PNG])
  expect((await phone.ask('GET', place(before.etag, 0))).json).toMatchObject({ error: { code: 'changed' }, etag: now.etag }) // prettier-ignore
  expect((await phone.ask('GET', place(now.etag, 1))).status).toBe(404)
  await phone.good('POST', '/notes/save', { path: 'Trip.md', etag: now.etag, changes: [{ from, to: from + 3, insert: '' }] }) // prettier-ignore
  expect(file('Trip.md')).toBe('# Trip\n\nBefore.\nAfter.\n')

  const again = await open('Trip.md')
  const text = await phone.good('POST', '/files?name=a.txt', Buffer.from('words'))
  const large = await phone.good('POST', '/files?name=b.png', Buffer.concat([PNG, Buffer.alloc(1.5 * 1024 * 1024)])) // prettier-ignore
  const put1 = (id: string) => phone.ask('POST', '/notes/save', { path: 'Trip.md', etag: again.etag, changes: [{ from: 0, to: 0, insert: '', picture: id }] }) // prettier-ignore
  expect((await put1(text.id)).json.error.message).toBe('Only PNG, JPEG, GIF and WebP pictures can stand in a note.') // prettier-ignore
  expect((await put1(large.id)).json.error.message).toBe('That picture is too large to keep in a note (1.5 MB at most).') // prettier-ignore
  expect((await put1(randomUUID())).json.error.message).toBe('Couldn’t find that file.')
})

test('a new note: its name from its title, a taken one gets a number, and once for one key', async () => {
  const { phone, file, acts } = await withNotes()
  const one = { key: key(), folder: 'Inbox', title: 'Call: Dana?', text: '- [ ] call\n' }
  expect(await phone.good('POST', '/notes', one)).toEqual({
    id: 'Inbox/Call Dana.md',
    nowHidden: false,
  })
  expect(await phone.good('POST', '/notes', one)).toEqual({
    id: 'Inbox/Call Dana.md',
    nowHidden: false,
  })
  expect(file('Inbox/Call Dana.md')).toBe('- [ ] call\n')
  expect(await phone.good('POST', '/notes', { ...one, key: key() })).toEqual({ id: 'Inbox/Call Dana 2.md', nowHidden: false }) // prettier-ignore
  // Another spelling of it is taken too.
  expect(await phone.good('POST', '/notes', { ...one, key: key(), title: 'CALL DANA' })).toEqual({ id: 'Inbox/CALL DANA 3.md', nowHidden: false }) // prettier-ignore
  expect(await phone.good('POST', '/notes', { key: key(), folder: '', title: '', text: '' })).toEqual({ id: 'Untitled.md', nowHidden: false }) // prettier-ignore
  expect((await phone.ask('POST', '/notes', { ...one, title: 'Other' })).json.error.code).toBe('key_used') // prettier-ignore
  expect(acts().map(([act]) => act)).toEqual(Array(4).fill('note_new'))
  for (const wrong of [
    { folder: 'Memory/lead' },
    { folder: 'memory/new' },
    { folder: '../out' },
    { folder: '.git' },
    { text: '---\na: b\n---\n' },
  ])
    expect((await phone.ask('POST', '/notes', { ...one, ...wrong, key: key() })).status).toBeGreaterThan(399) // prettier-ignore
})

test('tags, moving with the links that lead there, and the way back over older versions', async () => {
  const { phone, put, open, file, acts } = await withNotes()
  const id = await newNote(phone, 'Offer', '# Offer\n\nold words\n')
  put('Index.md', 'See [[Offer]].\n')
  await open('Index.md')
  const tagged = await phone.good('POST', '/notes/tag', { path: id, add: ['Big Deal'] })
  expect(tagged.tags).toEqual(['big-deal'])
  const to = 'Work/Quote.md'
  const move = { key: key(), path: id, etag: tagged.etag, to }
  expect((await phone.ask('POST', '/notes/move', { ...move, key: key(), etag: 'old' })).json).toMatchObject({ error: { code: 'changed' }, etag: tagged.etag }) // prettier-ignore
  expect((await phone.ask('POST', '/notes/move', { ...move, key: key(), to: 'Welcome.md' })).json.error.code).toBe('exists') // prettier-ignore
  const moved = await phone.good('POST', '/notes/move', move)
  expect(await phone.good('POST', '/notes/move', move)).toEqual(moved)
  expect(moved).toEqual({ path: to, etag: (await open(to)).etag, nowHidden: false })
  expect(file('Index.md')).toBe('See [[Quote]].\n')
  expect((await phone.ask('GET', `/notes/one?path=${id}`)).status).toBe(404)

  const text = (await open(to)).text
  const from = text.indexOf('old')
  await phone.good('POST', '/notes/save', { path: to, etag: moved.etag, changes: [{ from, to: from + 3, insert: 'new' }] }) // prettier-ignore
  const { items } = await phone.good('GET', `/notes/versions?path=${to}`)
  expect(items.map(({ by, words }: { by: string; words: string }) => `${by}: ${words}`)).toEqual(
    ['You: Changed', 'You: Moved or renamed', 'You: Changed', 'You: Written'], // prettier-ignore
  )
  const { commit } = items.at(-1)
  expect((await phone.good('GET', `/notes/version?path=${to}&commit=${commit}`)).text).toContain('old words') // prettier-ignore
  const { etag } = await open(to)
  expect((await phone.ask('POST', '/notes/restore', { key: key(), path: to, etag: moved.etag, commit })).json).toMatchObject({ error: { code: 'changed' }, etag }) // prettier-ignore
  const restored = await phone.good('POST', '/notes/restore', {
    key: key(),
    path: to,
    etag,
    commit,
  })
  expect(await open(to)).toMatchObject({ etag: restored.etag, text })
  expect(acts().map(([act]) => act)).toEqual(['note_new', 'note_tag', 'note_move', 'note_save', 'note_restore']) // prettier-ignore
})

test('deleted, listed for 30 days, brought back with what agents may do with it; and only when Git has this very text', async () => {
  const { score, phone, root, put, open } = await withNotes()
  const path = await newNote(phone, 'Private', '# My private one\n')
  await score.api('PUT', '/api/knowledge/access', { path, access: 'none' })
  const { etag } = await open(path)
  const gone = { key: key(), path, etag }
  expect((await phone.ask('POST', '/notes/delete', { ...gone, key: key(), etag: 'old' })).json).toMatchObject({ error: { code: 'changed' }, etag }) // prettier-ignore
  const { commit } = await phone.good('POST', '/notes/delete', gone)
  expect(await phone.good('POST', '/notes/delete', gone)).toEqual({ commit })
  expect(existsSync(join(root, path))).toBe(false)
  // Neither one that was only moved nor one that is there again stands in the list.
  const other = await newNote(phone, 'Mover')
  await phone.good('POST', '/notes/move', { key: key(), path: other, etag: (await open(other)).etag, to: 'Moved.md' }) // prettier-ignore
  const { items } = await phone.good('GET', '/notes/deleted')
  expect(items).toEqual([{ path, title: 'My private one', at: expect.any(String), commit }])
  const back = { key: key(), path, commit }
  expect(await phone.good('POST', '/notes/bring-back', back)).toEqual({
    path,
    etag,
    nowHidden: false,
  })
  expect(await phone.good('POST', '/notes/bring-back', back)).toEqual({
    path,
    etag,
    nowHidden: false,
  })
  expect(await open(path)).toMatchObject({ hidden: true, text: '# My private one\n' })
  expect((await phone.ask('POST', '/notes/bring-back', { ...back, key: key() })).json.error.code).toBe('exists') // prettier-ignore
  expect((await phone.good('GET', '/notes/deleted')).items).toEqual([])

  put('.gitignore', 'Drafts/\n')
  put('Drafts/Loose.md', 'in no version')
  const loose = await open('Drafts/Loose.md')
  expect(
    (await phone.ask('POST', '/notes/delete', { key: key(), path: loose.path, etag: loose.etag }))
      .json.error,
  ).toEqual({
    // prettier-ignore
    code: 'no_version',
    message: 'This note has no older version yet, so delete it on the web.',
  })
  expect(existsSync(join(root, loose.path))).toBe(true)
  expect(gitOut(root, 'fsck')).not.toMatch(/error/)
})

test('too long, or not clean UTF-8: to read only', async () => {
  const { phone, root, put, open, file } = await withNotes()
  put('Long.md', 'é'.repeat(APP_NOTE_MAX + 5))
  put('Latin.md', Buffer.from('caf\xe9\n', 'latin1'))
  const long = await open('Long.md')
  expect([long.readOnly, long.text.length]).toEqual(['long', APP_NOTE_MAX])
  const latin = await open('Latin.md')
  expect(latin.readOnly).toBe('coding')
  for (const { path, etag } of [long, latin]) {
    const { status, json } = await phone.ask('POST', '/notes/save', { path, etag, changes: [{ from: 0, to: 0, insert: 'x' }] }) // prettier-ignore
    expect([status, json.error.code]).toEqual([409, 'read_only'])
  }
  expect((await phone.ask('POST', '/notes/tag', { path: 'Latin.md', add: ['x'] })).status).toBe(409)
  expect(file('Long.md')).toHaveLength(APP_NOTE_MAX + 5)
  // It still goes away, and comes back byte for byte.
  const { commit } = await phone.good('POST', '/notes/delete', { key: key(), path: 'Latin.md', etag: latin.etag }) // prettier-ignore
  expect((await phone.good('GET', '/notes/deleted')).items.map(({ path }: AppNote) => path)).toContain('Latin.md') // prettier-ignore
  await phone.good('POST', '/notes/bring-back', { key: key(), path: 'Latin.md', commit })
  expect(filesIn(root)['Latin.md']).toBe('caf\xe9\n')
})

test('every odd note is shown as the shared file says, and a change at its end keeps the rest', async () => {
  const { phone, put, open, file } = await withNotes()
  for (const [n, { name, raw, text, pictures }] of ODD.entries()) {
    const path = `Odd/${n}.md`
    put(path, raw)
    const note: AppNote = await open(path)
    expect([note.text, note.pictures], name).toEqual([text, pictures])
    if (n % 5 !== 0) continue
    const at = note.text.length
    await phone.good('POST', '/notes/save', { path, etag: note.etag, changes: [{ from: at, to: at, insert: '+' }] }) // prettier-ignore
    expect(file(path), name).toBe(raw + '+')
  }
}, 60_000)

test('the stream names a note that changed, and both places of one that moved', async () => {
  const { score, phone, open } = await withNotes()
  const { frames } = await listen(phone)
  const told = () => frames.flatMap(({ event, data }) => (event === 'changed' && data.what === 'note' ? [data.id] : [])) // prettier-ignore
  const { etag } = await score.api<{ etag: string }>('PUT', '/api/knowledge/notes/By%20the%20web.md', { body: 'x', etag: null }) // prettier-ignore
  await until(() => told().includes('By the web.md'))
  expect(etag).toBe((await open('By the web.md')).etag)
  await phone.good('POST', '/notes/move', { key: key(), path: 'By the web.md', etag, to: 'By phone.md' }) // prettier-ignore
  await until(() => told().includes('By phone.md'))
})
