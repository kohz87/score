import fs from 'node:fs'
import path from 'node:path'
import type { KnowledgeAccess } from '@score/contract'
import fc from 'fast-check'
import { afterEach, expect, test } from 'vitest'
import { gitOut, makeVault, type Harness } from './helpers.ts'
import { memoryWorld, reopen } from './memory-helpers.ts'

// A text that agents may not see stays hidden from them, by whatever road it comes back or another note takes its place, on the web
// and on the phone (review of decision 238). Only a person opens it, with the switch on the web.

let h: Harness
afterEach(async () => {
  if (h.db.sqlite.isOpen) await h.cleanup()
})
const RIGHTS = ['none', 'read', 'edit'] as const
const right = (rel: string): KnowledgeAccess => h.vault.access(rel)
const at = (rel: string) => path.join(h.vaultDir, rel)
const versions = (rel: string) => h.vault.history(rel)
const oldest = async (rel: string) => (await versions(rel)).at(-1)!.commit
const write = (rel: string, body: string) => h.vault.writeNote(rel, { body, etag: null })
const hidden = async (rel: string, body = 'SECRET\n') => {
  await write(rel, body)
  await h.vault.setAccess(rel, 'none')
}
const remove = (rel: string) => h.vault.deleteNote(rel, 'you', { mustBeKept: true }) as Promise<string> // prettier-ignore

test('hide, delete, a new note there, delete it, bring back the first', async () => {
  h = await makeVault()
  await hidden('Pay.md')
  const commit = await remove('Pay.md')
  await write('Pay.md', 'new\n')
  expect(right('Pay.md')).toBe('none')
  await remove('Pay.md')
  await h.vault.bringBack('Pay.md', commit, 'you', {})
  expect(right('Pay.md')).toBe('none')
})

test('the place was opened for another note: the old text still comes back hidden, restored and brought back', async () => {
  for (const way of ['restore', 'bring back']) {
    h = await makeVault()
    await hidden('Pay.md')
    const commit = await remove('Pay.md')
    await write('Pay.md', 'new\n')
    await h.vault.setAccess('Pay.md', 'edit')
    if (way === 'restore') await h.vault.restoreNote('Pay.md', await oldest('Pay.md'))
    else {
      await remove('Pay.md')
      await h.vault.bringBack('Pay.md', commit, 'you', {})
    }
    expect(fs.readFileSync(at('Pay.md'), 'utf8')).toBe('SECRET\n')
    expect(right('Pay.md'), way).toBe('none')
    if (way === 'restore') await h.cleanup()
  }
})

test('an open note on a hidden place, and away again; a file and a zip there too', async () => {
  h = await makeVault()
  await hidden('Two.md')
  const commit = await remove('Two.md')
  await write('Open.md', 'open\n')
  await h.vault.moveNote('Open.md', 'Two.md', true)
  expect(right('Two.md')).toBe('none')
  await h.vault.moveNote('Two.md', 'Three.md', true)
  await h.vault.bringBack('Two.md', commit, 'you', {})
  expect(right('Two.md')).toBe('none')
  const csv = Buffer.from('a,1\n')
  await h.vault.docs.upload('Pay.csv', csv, 'ask')
  await h.vault.setAccess('Pay.csv', 'none')
  await h.vault.docs.delete('Pay.csv')
  await h.vault.docs.upload('Pay.csv', csv, 'ask')
  expect(right('Pay.csv')).toBe('none')
  await h.vault.docs.upload('Other.csv', csv, 'ask')
  await h.vault.docs.delete('Pay.csv')
  await h.vault.docs.move('Other.csv', 'Pay.csv')
  expect(right('Pay.csv')).toBe('none')
})

test('its text went elsewhere, or nobody knows how it was read: hidden', async () => {
  h = await makeVault()
  // Moved away and hidden there; its old place is open.
  await write('A.md', 'SECRET\n')
  const moved = await oldest('A.md')
  await h.vault.moveNote('A.md', 'B.md', true)
  await h.vault.setAccess('B.md', 'none')
  await h.vault.bringBack('A.md', moved, 'you', {})
  expect(right('A.md')).toBe('none')
  // Taken away outside of Score: it may stand anywhere.
  await write('C.md', 'c\n')
  fs.renameSync(at('C.md'), path.join(h.dir, 'C.md'))
  await h.vault.scanNow()
  await h.vault.commitOutside()
  await h.vault.bringBack('C.md', (await h.vault.deletedNotes()).find((one) => one.path === 'C.md')!.commit, 'you', {}) // prettier-ignore
  expect(right('C.md')).toBe('none')
  // From before Score wrote down what a place was, for a phone. The web: `rights-from-before.test.ts`.
  await write('D.md', 'd1\n')
  await h.vault.restoreNote('D.md', await oldest('D.md'))
  expect(right('D.md')).toBe('edit')
  h.db.sqlite.exec("UPDATE knowledge_rights_before SET until = '9999-01-01T00:00:00.000Z' WHERE fold = ''") // prettier-ignore
  await h.vault.restoreNote('D.md', await oldest('D.md'), 'you', {})
  expect(right('D.md')).toBe('none')
})

test('what was memory once comes back hidden to the note it became', async () => {
  h = await memoryWorld()
  const mine = 'Memory/builder/Mine.md'
  await write(mine, '- SECRET\n')
  await h.vault.moveNote(mine, 'Out.md', true)
  expect(right('Out.md')).toBe('read')
  await h.vault.setAccess('Out.md', 'edit')
  const { etag } = await h.vault.readNote('Out.md')
  await h.vault.writeNote('Out.md', { body: 'other\n', etag })
  const { commit } = (await versions('Out.md')).find((one) => /^[0-9a-f]{8}$/.test(one.commit))!
  await h.vault.restoreNote('Out.md', commit)
  expect(right('Out.md')).toBe('none')
})

test('a copy of a note is as hidden as that note: is, was, or is gone', async () => {
  h = await makeVault()
  await write('Open.md', 'open\n')
  await hidden('Is.md')
  await hidden('Was.md')
  await h.vault.setAccess('Was.md', 'edit')
  await write('Read.md', 'read\n')
  await h.vault.setAccess('Read.md', 'read')
  const cases = { 'Open.md': 'edit', 'Read.md': 'read', 'Is.md': 'none', 'Was.md': 'none', 'Gone.md': 'none', '../odd': 'none' } // prettier-ignore
  let n = 0
  for (const [textFrom, wanted] of Object.entries(cases)) {
    const rel = `Copy ${(n += 1)}.md`
    // Agents never see it, not even for the moment before the right is there.
    const seen: string[] = []
    const still = () => void seen.push(right(rel))
    await h.vault.writeNote(rel, { body: 'x', etag: null }, 'you', false, still, { textFrom })
    expect([textFrom, right(rel), seen.at(-1)]).toEqual([textFrom, wanted, wanted])
  }
})

test('a new note, a move or a return that is refused leaves the right and what was known of it', async () => {
  h = await makeVault()
  await write('Free.md', 'x\n')
  await h.vault.setAccess('Free.md', 'read')
  const commit = await remove('Free.md')
  await hidden('From.md')
  const rows = () => [
    h.db.sqlite.prepare('SELECT path, access FROM knowledge_rights ORDER BY path').all(),
    h.db.sqlite.prepare('SELECT * FROM knowledge_rights_before ORDER BY fold, access').all(),
  ]
  const before = rows()
  const last = (n: number) => () => {
    if ((n -= 1) < 0) throw new Error('removed')
  }
  const { vault } = h
  for (let n = 0; n < 2; n += 1) {
    await expect(vault.writeNote('Free.md', { body: 'y', etag: null }, 'you', false, last(n), { textFrom: 'From.md' })).rejects.toThrow('removed') // prettier-ignore
    await expect(vault.bringBack('Free.md', commit, 'you', { assertStill: last(n) })).rejects.toThrow('removed') // prettier-ignore
    await expect(vault.moveNote('From.md', 'Free.md', true, 'you', { assertStill: last(n) })).rejects.toThrow('removed') // prettier-ignore
    expect(rows(), String(n)).toEqual(before)
  }
  // The file system refuses the rename itself.
  const unsupported = Object.assign(vault, {
    moveNoReplace: () => Promise.reject(Object.assign(new Error('no'), { code: 'EIO' })),
  })
  await expect(unsupported.moveNote('From.md', 'Free.md', true)).rejects.toThrow('no')
  await expect(unsupported.writeNote('Free.md', { body: 'y', etag: null })).rejects.toThrow('no')
  expect(rows()[0]).toEqual(before[0])
})

test('Score stops in the middle of a move, before the file went: the next start puts the target’s right back', async () => {
  h = await memoryWorld()
  await write('Free.md', 'x\n')
  await h.vault.setAccess('Free.md', 'read')
  await remove('Free.md')
  h.db.sqlite.exec("INSERT INTO knowledge_rights VALUES ('Free.md', 'free.md', 'read') ON CONFLICT DO NOTHING") // prettier-ignore
  await hidden('From.md')
  const state = path.join(h.dir, 'home', 'knowledge')
  const kept = path.join(h.dir, 'kept')
  const { sqlite } = h.db
  Object.assign(h.vault, {
    moveNoReplace: () => {
      // As it stands on the disk at this moment.
      expect(right('Free.md')).toBe('none')
      fs.cpSync(state, kept, { recursive: true })
      return Promise.reject(new Error('stopped'))
    },
  })
  await expect(h.vault.moveNote('From.md', 'Free.md', true)).rejects.toThrow('stopped')
  sqlite.exec("UPDATE knowledge_rights SET access = 'none' WHERE path = 'Free.md'")
  fs.cpSync(kept, state, { recursive: true })
  await reopen(h)
  expect([right('Free.md'), right('From.md')]).toEqual(['read', 'none'])
  expect(fs.existsSync(at('From.md'))).toBe(true)
  expect((await h.vault.info()).moveIssue).toBeNull()
})

const deed = fc.record({
  way: fc.constantFrom('new', 'move', 'onto', 'delete', 'back', 'restore', 'outside', 'inbox', 'upload'), // prettier-ignore
  which: fc.nat(5),
  to: fc.nat(5),
})
test('whatever happens to notes, no text is open to agents that was closed to them', async () => {
  await fc.assert(
    fc.asyncProperty(
      fc.array(fc.constantFrom(...RIGHTS), { minLength: 3, maxLength: 3 }),
      fc.array(deed, { minLength: 1, maxLength: 9 }),
      async (rights, deeds) => {
        h = await makeVault()
        try {
          const places = ['A', 'B', 'C', 'Sub/D', 'Sub/E', 'Sub/F'].map((name) => `${name}.md`)
          for (const [n, access] of rights.entries()) {
            await write(places[n]!, `${access} ${n}\n`)
            await h.vault.setAccess(places[n]!, access)
          }
          const gone: [string, string][] = []
          for (const { way, which, to } of deeds) {
            const [rel, target] = [places[which]!, places[to]!]
            const isThere = fs.existsSync(at(rel))
            const isFree = !fs.existsSync(at(target))
            if (way === 'new' && !isThere) await write(rel, 'new\n')
            if (way === 'upload' && !isThere) await h.vault.docs.upload(rel, Buffer.from('up\n'), 'ask') // prettier-ignore
            if ((way === 'move' || way === 'onto') && isThere && isFree) await h.vault.moveNote(rel, target, true) // prettier-ignore
            if (way === 'delete' && isThere) gone.push([rel, await remove(rel)])
            if (way === 'back' && gone.length > 0) {
              const [place, commit] = gone[to % gone.length]!
              if (!fs.existsSync(at(place))) await h.vault.bringBack(place, commit, 'you', {})
            }
            if (way === 'restore' && isThere) {
              const all = await versions(rel)
              // A deletion has no text.
              await h.vault.restoreNote(rel, all[to % all.length]!.commit).catch(() => undefined)
            }
            if (way === 'outside' && isThere && isFree) {
              fs.mkdirSync(path.dirname(at(target)), { recursive: true })
              fs.renameSync(at(rel), at(target))
              await h.vault.scanNow()
            }
            if (way === 'inbox' && fs.existsSync(at('Sub'))) await h.vault.folderToInbox('Sub')
            for (const { path: now, access } of (await h.vault.tree()).notes) {
              const text = fs.readFileSync(at(now), 'utf8')
              const wanted = RIGHTS.findIndex((one) => text.startsWith(one))
              if (wanted !== -1) expect(RIGHTS.indexOf(access), `${way}: ${now} ${text}`).toBeLessThanOrEqual(wanted) // prettier-ignore
            }
          }
          expect(gitOut(h.vaultDir, 'fsck')).not.toMatch(/error/)
        } finally {
          await h.cleanup()
        }
      },
    ),
    { numRuns: 40, examples: [[['none', 'edit', 'read'], [{ way: 'delete', which: 0, to: 0 }, { way: 'new', which: 0, to: 0 }, { way: 'restore', which: 0, to: 2 }]]] }, // prettier-ignore
  )
}, 180_000)
