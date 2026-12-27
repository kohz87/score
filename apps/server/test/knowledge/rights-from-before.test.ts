import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { gitOut, makeVault, type Harness } from './helpers.ts'

// Texts that ended before migration 0163, when nobody wrote down what a place was (second review of decision 238). The web gives them
// the right of now when Git shows one note all the time; a phone hides them. What is known to have been hidden is hidden on both.

let h: Harness
beforeEach(async () => {
  h = await makeVault()
})
afterEach(() => h.cleanup())
const right = (rel: string) => h.vault.access(rel)
const at = (rel: string) => path.join(h.vaultDir, rel)
const oldest = async (rel: string) => (await h.vault.history(rel)).at(-1)!.commit
const write = async (rel: string, body: string) => {
  const etag = fs.existsSync(at(rel)) ? (await h.vault.readNote(rel)).etag : null
  // Another place each time, so each is a version.
  const writer = `phone:${body}`
  await h.vault.writeNote(rel, { body, etag }, 'you', false, undefined, { writer })
}
/** All until now was before the update. */
const update = async () => {
  h.db.sqlite.exec('DELETE FROM knowledge_rights_before')
  h.db.sqlite
    .prepare("INSERT INTO knowledge_rights_before VALUES ('', 'none', ?)")
    .run(new Date().toISOString())
  // Git's times are whole seconds.
  await new Promise((done) => setTimeout(done, 1001 - (Date.now() % 1000)))
}
const onWeb = async (rel: string, commit?: string) =>
  h.vault.restoreNote(rel, commit ?? (await oldest(rel)))
const onPhone = async (rel: string, commit?: string) =>
  h.vault.restoreNote(rel, commit ?? (await oldest(rel)), 'you', {})

test.each(['edit', 'read'] as const)('one note all the time that agents may %s: so on the web, hidden from a phone, and both say it', async (access) => {
  await write('A.md', 'one')
  await write('A.md', 'two')
  await h.vault.moveNote('A.md', 'B.md', true)
  await write('B.md', 'three')
  if (access === 'read') await h.vault.setAccess('B.md', access)
  await update()
  expect(await onWeb('B.md')).toMatchObject({ nowHidden: false })
  expect([right('B.md'), fs.readFileSync(at('B.md'), 'utf8')]).toEqual([access, 'one'])
  expect(await onPhone('B.md')).toMatchObject({ nowHidden: true })
  expect(right('B.md')).toBe('none')
  // It was hidden already.
  expect(await onPhone('B.md')).toMatchObject({ nowHidden: false })
}) // prettier-ignore

test('what ended after the update is known: open for a phone too', async () => {
  await write('A.md', 'one')
  await update()
  await write('A.md', 'two')
  expect(await onPhone('A.md')).toMatchObject({ nowHidden: false })
  expect(right('A.md')).toBe('edit')
})

test('known to have been hidden: hidden on the web, however open it is now', async () => {
  await write('A.md', 'SECRET')
  await write('A.md', 'clean')
  await update()
  await h.vault.setAccess('A.md', 'none')
  await h.vault.setAccess('A.md', 'edit')
  expect(await onWeb('A.md')).toMatchObject({ nowHidden: true })
  expect(right('A.md')).toBe('none')
})

test('a known limit of the web: hidden, cleaned and opened, all before the update, gives the old text back open', async () => {
  await write('A.md', 'SECRET')
  await h.vault.setAccess('A.md', 'none')
  await write('A.md', 'clean')
  await h.vault.setAccess('A.md', 'edit')
  await update()
  await onWeb('A.md')
  expect(right('A.md')).toBe('edit')
  await write('A.md', 'clean again')
  await onPhone('A.md')
  expect(right('A.md')).toBe('none')
})

test('Git shows a break: another note was there, or somebody moved it outside of Score', async () => {
  await write('A.md', 'one')
  const old = await oldest('A.md')
  await h.vault.deleteNote('A.md')
  await write('A.md', 'another note')
  await write('C.md', 'here is one\nand two\nand three\n')
  fs.renameSync(at('C.md'), at('D.md'))
  await h.vault.scanNow()
  await h.vault.commitOutside()
  await write('D.md', 'here is one\nand two\nand four\n')
  await update()
  expect(await onWeb('A.md', old)).toMatchObject({ nowHidden: true })
  expect(right('A.md')).toBe('none')
  expect(await onWeb('D.md')).toMatchObject({ nowHidden: true })
  expect(right('D.md')).toBe('none')
})

test('deleted in Score before the update: on the web as it was last, hidden from a phone', async () => {
  for (const [rel, access] of [['Open.md', 'edit'], ['Read.md', 'read'], ['Shut.md', 'none']] as const) {
    await write(rel, `text of ${rel}`)
    if (access !== 'edit') await h.vault.setAccess(rel, access)
    await h.vault.deleteNote(rel)
  } // prettier-ignore
  await update()
  const gone = await h.vault.deletedNotes()
  const commit = (rel: string) => gone.find((one) => one.path === rel)!.commit
  await onWeb('Open.md', commit('Open.md'))
  await onWeb('Read.md', commit('Read.md'))
  await onWeb('Shut.md', commit('Shut.md'))
  expect(['Open.md', 'Read.md', 'Shut.md'].map(right)).toEqual(['edit', 'read', 'none'])
  await h.vault.deleteNote('Open.md')
  await update()
  expect(await h.vault.bringBack('Open.md', commit('Open.md'), 'you', {})).toMatchObject({ nowHidden: true }) // prettier-ignore
  expect(right('Open.md')).toBe('none')
})

test('a commit from a clock that was ahead hides nothing that was hidden', async () => {
  await write('A.md', 'SECRET')
  await h.vault.setAccess('A.md', 'none')
  fs.writeFileSync(at('A.md'), 'clean')
  gitOut(h.vaultDir, 'add', '-A')
  const ahead = new Date(Date.now() + 86_400_000).toISOString()
  const who = ['-c', 'user.name=Score test', '-c', 'user.email=test@score.invalid']
  execFileSync('git', ['-C', h.vaultDir, ...who, 'commit', '-qm', 'mine'], {
    env: { ...process.env, GIT_COMMITTER_DATE: ahead, GIT_AUTHOR_DATE: ahead },
  })
  await h.vault.scanNow()
  await h.vault.setAccess('A.md', 'edit')
  await onWeb('A.md')
  expect(right('A.md')).toBe('none')
  await h.vault.setAccess('A.md', 'edit')
  await onPhone('A.md')
  expect(right('A.md')).toBe('none')
})

test('a file that goes away during a save or a tag: “removed”, as a deleted note, never an error of Score’s own', async () => {
  await write('A.md', 'one')
  const { etag } = await h.vault.readNote('A.md')
  const vault = h.vault as unknown as { commitOutside(): Promise<void> }
  const commitOutside = vault.commitOutside.bind(h.vault)
  vault.commitOutside = async () => {
    await commitOutside()
    fs.rmSync(at('A.md'), { force: true })
  }
  const removed = { status: 412, code: 'precondition_failed', details: { etag: null } }
  await expect(h.vault.writeNote('A.md', { body: 'two', etag })).rejects.toMatchObject(removed)
  fs.writeFileSync(at('A.md'), 'one')
  await expect(h.vault.tagNote('A.md', { add: ['x'], remove: [] })).rejects.toMatchObject(removed)
})
