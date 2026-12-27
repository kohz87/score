import fs from 'node:fs'
import path from 'node:path'
import { afterEach, describe, expect, test } from 'vitest'
import { hashOfFact } from '../../src/knowledge/memory/lines.ts'
import { gitOut, type Harness } from './helpers.ts'
import { memoryWorld } from './memory-helpers.ts'

// Whoever moves, deletes, restores or forgets a note may say which text they saw, and may be asked at the last moment (decision 238).
// The web says neither, and nothing changes for it.

let h: Harness
afterEach(() => h.cleanup())
const MINE = 'Memory/builder/Mine.md'
const FILES = {
  'One.md': 'one\n',
  'Links.md': 'See [[One]].\n',
  [MINE]: '- Short mails\n- Quiet Fridays\n',
}
async function world() {
  const { [MINE]: mine, ...shared } = FILES
  const made = await memoryWorld(shared)
  await made.vault.writeNote(MINE, { body: mine, etag: null })
  return made
}
const texts = () =>
  Object.fromEntries(
    Object.keys(FILES).map((rel) => {
      const file = path.join(h.vaultDir, rel)
      return [rel, fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null]
    }),
  )
type Guard = NonNullable<Parameters<Harness['vault']['moveNote']>[4]>
const first = () =>
  gitOut(h.vaultDir, 'log', '--reverse', '--format=%H', '--', 'One.md').split('\n')[0]!
const WAYS: [string, string, (guard?: Guard) => Promise<unknown>][] = [
  ['moveNote', 'One.md', (guard) => h.vault.moveNote('One.md', 'Two.md', true, 'you', guard)],
  ['deleteNote', 'One.md', (guard) => h.vault.deleteNote('One.md', 'you', guard)],
  ['deleteNote in memory', MINE, (guard) => h.vault.deleteNote(MINE, 'you', guard)],
  ['restoreNote', 'One.md', (guard) => h.vault.restoreNote('One.md', first(), 'you', guard)],
  ['forgetNote', MINE, (guard) => h.vault.forgetNote(MINE, guard)],
  ['forgetFact', MINE, (guard) => h.vault.forgetFact(MINE, hashOfFact('Short mails'), guard)],
]
const etagOfNow = async (rel: string) => (await h.vault.noteFile(rel)).etag

describe.each(WAYS)('%s', (name, rel, act) => {
  test('does nothing for who saw another text, or may no longer', async () => {
    h = await world()
    const etag = await etagOfNow(rel)
    if (name === 'restoreNote') {
      await h.vault.writeNote(rel, { body: 'other\n', etag })
    }
    const before = texts()
    const now = await etagOfNow(rel)
    await expect(act({ etag: 'another' })).rejects.toMatchObject({ status: 412, details: { etag: now } }) // prettier-ignore
    const gone = new Error('removed')
    let asked = 0
    const at = (last: number) => () => {
      asked += 1
      if (asked >= last) throw gone
    }
    // At its first question, and at every later one.
    let went = false
    for (let last = 1; !went; last += 1) {
      asked = 0
      went = await act({ etag: now, assertStill: at(last) }).then(
        () => true,
        (error: unknown) => {
          expect(error).toBe(gone)
          return false
        },
      )
      if (!went) expect(texts(), `question ${last}`).toEqual(before)
      expect(last).toBeLessThan(9)
    }
    if (name !== 'restoreNote') expect(texts()).not.toEqual(before)
    expect(h.db.sqlite.prepare('SELECT count(*) AS n FROM memory_forgets').get()).toEqual({ n: 0 })
  })

  test('asks nobody who says nothing, as the web does', async () => {
    h = await world()
    await expect(act()).resolves.not.toThrow()
  })
})

test('a move that is refused at the last moment leaves both rights as they were', async () => {
  h = await world()
  const right = (rel: string, access: string) =>
    h.db.sqlite.prepare('INSERT INTO knowledge_rights (path, fold, access) VALUES (?, ?, ?)').run(rel, rel.toLowerCase(), access) // prettier-ignore
  const rights = () => h.db.sqlite.prepare('SELECT path, access FROM knowledge_rights ORDER BY path').all() // prettier-ignore
  right('One.md', 'read')
  // One that agents may not see stood there once.
  right('Two.md', 'none')
  const before = rights()
  let asked = 0
  const assertStill = () => {
    if ((asked += 1) === 2) throw new Error('removed')
  }
  await expect(h.vault.moveNote('One.md', 'Two.md', true, 'you', { assertStill })).rejects.toThrow('removed') // prettier-ignore
  expect(rights()).toEqual(before)
  await h.vault.moveNote('One.md', 'Three.md', true)
  expect(fs.existsSync(path.join(h.vaultDir, 'Three.md'))).toBe(true)
})
