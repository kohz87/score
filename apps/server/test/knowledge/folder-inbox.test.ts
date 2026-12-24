import fs from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { makeVault, type Harness } from './helpers.ts'

// RT.U2-12: a deleted folder gives its notes and files to the Inbox; search finds folder and tags too.

let h: Harness
beforeEach(async () => {
  h = await makeVault({
    files: {
      'start.md': '[[Old/plan]] and [[deep]]\n',
      'inbox/plan.md': '---\ntags: [new idea, Größe]\n---\n# There before\n',
      'Old/plan.md': '# Plan\n\nhello\n',
      'Old/Sub/deep.md': '---\ntags: plan/next\n---\ndeep words\n',
      'Old/table.csv': 'a,1\n',
      'Old/.keep': '',
    },
  })
})
afterEach(() => h.cleanup())
const there = (rel: string) => fs.existsSync(path.join(h.vaultDir, rel))

test('everything goes to the Inbox there is, a taken name gets a number, links follow', async () => {
  await h.vault.setAccess('Old/plan.md', 'read')
  const done = await h.vault.folderToInbox('Old')
  expect(done.inbox).toBe('inbox')
  expect(done.moved.sort((a, b) => (a.from < b.from ? -1 : 1))).toEqual([
    { from: 'Old/Sub/deep.md', to: 'inbox/deep.md' },
    { from: 'Old/plan.md', to: 'inbox/plan (2).md' },
    { from: 'Old/table.csv', to: 'inbox/table.csv' },
  ])
  // What Score doesn't manage stays, and says so.
  expect(done.leftBehind.map((one) => one.path)).toEqual(['Old/.keep'])
  expect(there('Old/.keep')).toBe(true)
  expect(there('Old/Sub')).toBe(false)
  const start = await h.vault.readNote('start.md')
  expect(start.links.map((link) => link.path)).toEqual(['inbox/plan (2).md', 'inbox/deep.md'])
  expect((await h.vault.readNote('inbox/plan (2).md')).access).toBe('read')
  expect((await h.vault.readNote('inbox/plan.md')).body).toBe('# There before\n')
})

test('one that can’t move stays where it is, with its folder, and the rest goes', async () => {
  const move = h.vault.moveNote.bind(h.vault)
  vi.spyOn(h.vault, 'moveNote').mockImplementation((from, ...rest) =>
    from === 'Old/plan.md' ? Promise.reject(new Error('The disk is full.')) : move(from, ...rest),
  )
  const done = await h.vault.folderToInbox('Old')
  expect(done.leftBehind).toContainEqual({ path: 'Old/plan.md', reason: 'The disk is full.' })
  expect(there('Old/plan.md')).toBe(true)
  expect(there('inbox/deep.md')).toBe(true)
})

test('the Inbox itself goes only when it is empty; a vault without one gets it', async () => {
  await expect(h.vault.folderToInbox('inbox')).rejects.toMatchObject({ code: 'inbox_in_use' })
  await h.vault.deleteNote('inbox/plan.md')
  await h.vault.folderToInbox('inbox')
  expect(there('inbox')).toBe(false)
  expect((await h.vault.folderToInbox('Old/Sub')).moved).toEqual([
    { from: 'Old/Sub/deep.md', to: 'Inbox/deep.md' },
  ])
})

test('search finds title, text, folder, file names and tags; #tag finds tags only', () => {
  const found = (query: string) => h.vault.search(query, 20).map((hit) => hit.path).sort() // prettier-ignore
  expect(found('hello')).toEqual(['Old/plan.md'])
  expect(found('Sub')).toEqual(['Old/Sub/deep.md'])
  expect(found('old table')).toEqual(['Old/table.csv'])
  expect(found('grosse')).toEqual([])
  expect(found('größe')).toEqual(['inbox/plan.md'])
  expect(found('#Größe')).toEqual(['inbox/plan.md'])
  // `new idea` in a list is one tag, as in every other place that has to do with tags.
  expect(found('#new-i')).toEqual(['inbox/plan.md'])
  expect(found('#plan')).toEqual(['Old/Sub/deep.md'])
  expect(found('#plan deep')).toEqual(['Old/Sub/deep.md'])
  expect(found('#plan hello')).toEqual([])
  expect(found('#nothing')).toEqual([])
  expect(found('#')).toEqual([])
})

test('notes indexed before tags were have them after the next start, their authors unchanged', async () => {
  h.db.tx((sqlite) => {
    sqlite.exec("DELETE FROM knowledge_tags; UPDATE knowledge_fts SET tags = ''")
    sqlite.exec("UPDATE knowledge_notes SET last_author = 'agent:builder'")
  })
  await h.vault.start()
  const note = (await h.vault.tree()).notes.find((one) => one.path === 'Old/Sub/deep.md')!
  expect(note).toMatchObject({ tags: ['plan/next'], lastAuthor: { agentId: 'builder' } })
  expect(h.vault.search('#plan/next', 5)).toHaveLength(1)
  expect(h.vault.search('next', 5).map((hit) => hit.path)).toEqual(['Old/Sub/deep.md'])
})
