import fs from 'node:fs'
import path from 'node:path'
import fc from 'fast-check'
import { afterEach, expect, test } from 'vitest'
import { gitOut, makeVault, type Harness } from './helpers.ts'

// Bytes that aren't clean UTF-8 are never written anew, whoever changes something else (review of decision 238). The web and the
// phone go through the same functions.

let h: Harness
afterEach(async () => {
  if (h.db.sqlite.isOpen) await h.cleanup()
})
const at = (rel: string) => path.join(h.vaultDir, rel)
const latin = (text: string) => Buffer.from(text, 'latin1')
const put = async (rel: string, bytes: Buffer) => {
  fs.writeFileSync(at(rel), bytes)
  await h.vault.scanNow()
}
const bytesOf = (rel: string) => fs.readFileSync(at(rel))

test('a move leaves a note with odd bytes as it is and says so; the others follow', async () => {
  h = await makeVault({ files: { 'Target.md': 'x\n', 'Good.md': 'See [[Target]]\n' } })
  const odd = latin('caf\xe9 [[Target]]\n')
  await put('Latin.md', odd)
  const moved = await h.vault.moveNote('Target.md', 'New.md', true)
  expect(bytesOf('Latin.md')).toEqual(odd)
  expect(bytesOf('Good.md').toString()).toBe('See [[New]]\n')
  expect(moved).toMatchObject({ updatedNotes: 1, skipped: [{ path: 'Latin.md', reason: expect.stringContaining('UTF-8') }] }) // prettier-ignore
  // One with a link to itself moves with its bytes.
  const self = latin('caf\xe9 [[Self]]\n')
  await put('Self.md', self)
  expect((await h.vault.moveNote('Self.md', 'Own.md', true)).skipped).toHaveLength(1)
  expect(bytesOf('Own.md')).toEqual(self)
})

test('an older version comes back byte for byte, on the web and after a deletion', async () => {
  h = await makeVault()
  const odd = latin('caf\xe9\n')
  await put('Latin.md', odd)
  await h.vault.commitOutside()
  const old = gitOut(h.vaultDir, 'rev-parse', 'HEAD').trim()
  await put('Latin.md', Buffer.from('clean\n'))
  await h.vault.restoreNote('Latin.md', old)
  expect(bytesOf('Latin.md')).toEqual(odd)
  await h.vault.deleteNote('Latin.md')
  const [gone] = await h.vault.deletedNotes()
  expect(gone).toMatchObject({ path: 'Latin.md' })
  await h.vault.bringBack('Latin.md', gone!.commit, 'you', {})
  expect(bytesOf('Latin.md')).toEqual(odd)
})

test('a save, a tag or an agent never writes over odd bytes, but another whole file may take its place', async () => {
  h = await makeVault()
  const odd = latin('caf\xe9\n')
  await put('Latin.md', odd)
  const { etag, body } = await h.vault.readNote('Latin.md')
  const refused = { status: 409, code: 'read_only' }
  const save = { body: `${body}more`, etag }
  await expect(h.vault.writeNote('Latin.md', save)).rejects.toMatchObject(refused)
  await expect(h.vault.writeNote('Latin.md', save, { agentId: 'builder' })).rejects.toMatchObject(refused) // prettier-ignore
  await expect(h.vault.tagNote('Latin.md', { add: ['x'], remove: [] })).rejects.toMatchObject(refused) // prettier-ignore
  expect(bytesOf('Latin.md')).toEqual(odd)
  await h.vault.docs.upload('Latin.md', Buffer.from('clean\n'), 'replace')
  expect(bytesOf('Latin.md').toString()).toBe('clean\n')
})

test('of any bytes: a move of another note and a return change none', async () => {
  h = await makeVault({ files: { 'T.md': 'x\n' } })
  let n = 0
  const piece = fc.oneof(
    fc.uint8Array({ maxLength: 6 }).map((bytes) => Buffer.from(bytes)),
    fc.constantFrom('[[T]]', '\n', '\r\n', '---\n', 'é').map((text) => Buffer.from(text)),
  )
  await fc.assert(
    fc.asyncProperty(fc.array(piece, { minLength: 1, maxLength: 6 }), async (pieces) => {
      const bytes = Buffer.concat(pieces)
      const isClean = Buffer.from(bytes.toString('utf8')).equals(bytes)
      const rel = `N${(n += 1)}.md`
      await put(rel, bytes)
      const [from, to] = n % 2 === 1 ? ['T.md', 'U.md'] : ['U.md', 'T.md']
      await h.vault.moveNote(from, to, true)
      if (!isClean) expect(bytesOf(rel)).toEqual(bytes)
      const now = bytesOf(rel)
      const commit = await h.vault.deleteNote(rel, 'you', { mustBeKept: true })
      await h.vault.bringBack(rel, commit!, 'you', {})
      expect(bytesOf(rel)).toEqual(now)
      fs.unlinkSync(at(rel))
    }),
    { numRuns: 25 },
  )
}, 60_000)

test('a deleted note is listed also when one like it came in the same change; one that only moved is not', async () => {
  const like = Array.from({ length: 40 }, (_, n) => `line ${n}`).join('\n')
  h = await makeVault({ files: { 'Old.md': `${like}\n`, 'Same.md': 'the same\n' } })
  await h.vault.commitOutside()
  fs.renameSync(at('Same.md'), at('Moved.md'))
  fs.unlinkSync(at('Old.md'))
  fs.writeFileSync(at('Like.md'), `${like}\nand one more\n`)
  await h.vault.commitOutside()
  await h.vault.scanNow()
  expect((await h.vault.deletedNotes()).map((one) => one.path)).toEqual(['Old.md'])
})

test('two places never share a version: what one replaced is kept, in both directions', async () => {
  h = await makeVault()
  const save = async (rel: string, body: string, writer?: string) => {
    const etag = fs.existsSync(at(rel)) ? (await h.vault.readNote(rel)).etag : null
    await h.vault.writeNote(rel, { body, etag }, 'you', false, undefined, { writer })
  }
  const texts = async (rel: string) => {
    const all = await h.vault.history(rel)
    return Promise.all(all.map(async ({ commit }) => (await h.vault.version(rel, commit)).body))
  }
  const [one, two] = ['phone:one', 'phone:two']
  await save('A.md', 'web 1')
  await save('A.md', 'web 2')
  await save('A.md', 'phone 1', one)
  await save('A.md', 'phone 2', one)
  await save('A.md', 'web 3')
  await save('A.md', 'phone 3', one)
  await save('A.md', 'other phone', two)
  // The saves of one place within a minute are one version, as they were.
  expect(await texts('A.md')).toEqual(['other phone', 'phone 3', 'web 3', 'phone 2', 'web 2'])
  await h.vault.tagNote('A.md', { add: ['x'], remove: [] })
  expect(await texts('A.md')).toHaveLength(6)
})
