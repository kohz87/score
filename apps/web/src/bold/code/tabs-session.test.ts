import { expect, test } from 'vitest'
import { ApiError } from '../../data/api.ts'
import { withEnds, withoutEnds } from './line-ends.ts'
import { fileOf, folderKeyOf, isUnsaved, type Latest } from './tabs-model.ts'
import { createTabsSession } from './tabs-session.ts'
import { KEPT_MAX_CHARS, type TabStorage } from './tabs-store.ts'

const KEY = folderKeyOf('agent:builder', '/work/a')
const text = (value: string): Latest => ({ kind: 'text', text: value, etag: value, eol: '\n' })
const settle = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve()
}

/** Requests wait here until the test answers them. */
function stage(storage: TabStorage | null = null) {
  const reads: { path: string; answer: (latest: Latest) => void; fail: (e: unknown) => void }[] = []
  const writes: { path: string; text: string; etag: string | null; answer: (etag: string) => void; fail: (e: unknown) => void }[] = [] // prettier-ignore
  let id = 0
  const session = createTabsSession({
    storage,
    newId: () => String(++id),
    sentence: () => 'Couldn’t save this file. Try again.',
    later: () => () => undefined,
    api: {
      read: (_, path) =>
        new Promise((answer, fail) => {
          reads.push({ path, answer, fail })
        }),
      write: (_, path, file) =>
        new Promise((answer, fail) => {
          writes.push({ path, text: file.text, etag: file.etag, answer, fail })
        }),
    },
  })
  const file = (path: string) => fileOf(session.getSnapshot().model, KEY, path)!
  const open = async (path: string, value: string) => {
    session.open(KEY, path)
    reads.at(-1)!.answer(text(value))
    await settle()
  }
  return { session, reads, writes, file, open }
}
const changed = (etag: string | null) =>
  new ApiError(412, 'precondition_failed', 'Changed.', { etag })

test('an answer to A that comes after switching to B changes A only (fixed-bugs-1 #27)', async () => {
  const { session, writes, file, open } = stage()
  await open('a', 'one')
  session.type(KEY, 'a', 'one of mine')
  void session.save(KEY, 'a')
  await open('b', 'two')
  session.type(KEY, 'b', 'two of mine')
  writes[0]!.answer('etag of a')
  await settle()
  expect(file('a').base).toEqual({ text: 'one of mine', etag: 'etag of a' })
  expect(file('b')).toMatchObject({ text: 'two of mine', base: { text: 'two', etag: 'two' } })
  void session.save(KEY, 'b')
  expect(writes[1]).toMatchObject({ path: 'b', text: 'two of mine', etag: 'two' })
})

test('what is typed while a save is out stays, and is not called saved', async () => {
  const { session, writes, file, open } = stage()
  await open('a', 'one')
  session.type(KEY, 'a', 'two')
  void session.save(KEY, 'a')
  session.type(KEY, 'a', 'three')
  writes[0]!.answer('two')
  await settle()
  expect(file('a').text).toBe('three')
  expect(isUnsaved(file('a'))).toBe(true)
})

test('Save pressed while a save is out: what was typed since goes too, once, and only when the first was taken', async () => {
  const { session, writes, file, open } = stage()
  await open('a', 'one')
  session.type(KEY, 'a', 'two')
  void session.save(KEY, 'a')
  // Nothing new yet: nothing more to save.
  void session.save(KEY, 'a')
  writes[0]!.answer('two')
  await settle()
  expect(writes).toHaveLength(1)
  session.type(KEY, 'a', 'three')
  void session.save(KEY, 'a')
  session.type(KEY, 'a', 'four')
  void session.save(KEY, 'a')
  void session.save(KEY, 'a')
  writes[1]!.answer('three')
  await settle()
  expect(writes[2]).toMatchObject({ text: 'four', etag: 'three' })
  writes[2]!.answer('four')
  await settle()
  expect(writes).toHaveLength(3)
  expect(isUnsaved(file('a'))).toBe(false)
  // The first is refused: the person has to choose, so nothing follows by itself.
  session.type(KEY, 'a', 'five')
  void session.save(KEY, 'a')
  session.type(KEY, 'a', 'six')
  void session.save(KEY, 'a')
  writes[3]!.fail(new TypeError('Failed to fetch'))
  await settle()
  expect(writes).toHaveLength(4)
  expect(file('a')).toMatchObject({ text: 'six', problem: 'Couldn’t save this file. Try again.' })
})

test('a read that began before a save says nothing: the old text never comes back', async () => {
  const { session, reads, writes, file, open } = stage()
  await open('a', 'one')
  session.look(KEY, 'a')
  session.type(KEY, 'a', 'two')
  void session.save(KEY, 'a')
  writes[0]!.answer('two')
  await settle()
  reads[1]!.answer(text('one'))
  await settle()
  expect(file('a')).toMatchObject({ text: 'two', disk: null })
  // And the page looks once more.
  reads.at(-1)!.answer(text('two'))
  expect(reads.length).toBeGreaterThan(2)
})

test('a save whose answer was lost is no quarrel with oneself', async () => {
  const { session, reads, writes, file, open } = stage()
  await open('a', 'one')
  session.type(KEY, 'a', 'two')
  void session.save(KEY, 'a')
  writes[0]!.fail(new TypeError('Failed to fetch'))
  await settle()
  expect(file('a').problem).toBe('Couldn’t save this file. Try again.')
  session.type(KEY, 'a', 'three')
  reads.at(-1)!.answer(text('two'))
  await settle()
  expect(file('a')).toMatchObject({ text: 'three', disk: null, base: { text: 'two' } })
})

test('another version: nothing is chosen, "Keep mine" goes over the one that was shown only', async () => {
  const { session, reads, writes, file, open } = stage()
  await open('a', 'one')
  session.type(KEY, 'a', 'mine')
  void session.save(KEY, 'a')
  writes[0]!.fail(changed('theirs'))
  await settle()
  reads.at(-1)!.answer(text('theirs'))
  await settle()
  expect(file('a')).toMatchObject({ text: 'mine', disk: { text: 'theirs', gone: false } })
  // Ctrl+S isn't a choice.
  void session.save(KEY, 'a')
  expect(writes).toHaveLength(1)
  void session.keepMine(KEY, 'a')
  expect(writes[1]).toMatchObject({ text: 'mine', etag: 'theirs' })
  writes[1]!.fail(changed('newer'))
  await settle()
  reads.at(-1)!.answer(text('newer'))
  await settle()
  expect(file('a').disk?.text).toBe('newer')
  session.takeTheirs(KEY, 'a')
  expect(file('a')).toMatchObject({ text: 'newer', disk: null })
  expect(isUnsaved(file('a'))).toBe(false)
})

test('a file that became something else than text is written over with one "Keep mine"', async () => {
  const { session, reads, writes, file, open } = stage()
  await open('a', 'one')
  session.type(KEY, 'a', 'mine')
  session.look(KEY, 'a')
  reads.at(-1)!.answer({ kind: 'other', reason: 'binary', size: 9 })
  await settle()
  void session.keepMine(KEY, 'a')
  writes[0]!.fail(changed('of the picture'))
  await settle()
  reads.at(-1)!.answer({ kind: 'other', reason: 'binary', size: 9 })
  await settle()
  expect(writes[1]).toMatchObject({ text: 'mine', etag: 'of the picture' })
  writes[1]!.answer('mine')
  await settle()
  expect(file('a')).toMatchObject({ disk: null, base: { etag: 'mine' } })
})

test('a deleted file keeps its tab and its text, and is made anew only when asked', async () => {
  const { session, reads, writes, file, open } = stage()
  await open('a', 'one')
  session.look(KEY, 'a')
  reads.at(-1)!.answer({ kind: 'gone' })
  await settle()
  expect(file('a')).toMatchObject({ text: 'one', disk: { gone: true } })
  expect(isUnsaved(file('a'))).toBe(true)
  void session.keepMine(KEY, 'a')
  expect(writes[0]).toMatchObject({ text: 'one', etag: null })
})

test('a page loaded anew has the texts again; more than fits asks before it goes', async () => {
  const kept = new Map<string, string>()
  const storage: TabStorage = {
    getItem: (name) => kept.get(name) ?? null,
    setItem: (name, value) => void kept.set(name, value),
    removeItem: (name) => void kept.delete(name),
  }
  const first = stage(storage)
  await first.open('a', 'one')
  await first.open('b', 'two')
  first.session.type(KEY, 'a', 'mine')
  expect(first.session.leaving()).toBe(false)
  const second = stage(storage)
  expect(second.file('a')).toMatchObject({ text: 'mine', base: { text: 'one', etag: 'one' } })
  expect(second.file('b').text).toBeNull()
  second.session.type(KEY, 'a', 'x'.repeat(KEPT_MAX_CHARS))
  expect(second.session.leaving()).toBe(true)
  // A full store: what is in it would be older than the screen.
  const full = stage({ ...storage, setItem: () => { throw new Error('QuotaExceededError') } }) // prettier-ignore
  await full.open('a', 'one')
  full.session.type(KEY, 'a', 'later')
  expect(full.session.leaving()).toBe(true)
  expect(kept.size).toBe(0)
})

test('a file with the line ends of Windows gets them back', () => {
  const raw = 'one\r\ntwo\r\n'
  expect(withoutEnds(raw)).toEqual({ text: 'one\ntwo\n', eol: '\r\n' })
  expect(withEnds(withoutEnds(raw))).toBe(raw)
  expect(withEnds(withoutEnds('one\ntwo'))).toBe('one\ntwo')
  expect(withoutEnds('no end').eol).toBe('\n')
})
