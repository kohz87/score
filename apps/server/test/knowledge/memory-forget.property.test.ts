import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import fc from 'fast-check'
import { afterEach, expect, test } from 'vitest'
import { hashOfFact } from '../../src/knowledge/memory/lines.ts'
import type { Harness } from './helpers.ts'
import '../helpers/fast-check-seed.ts'
import { filesWith, gitHolds, lookAt, memoryWorld, reopen, tell, WORK } from './memory-helpers.ts'

// RT.U2-13, 4: what is forgotten is nowhere: not in the file, the versions, the index, the database's own files or any object of
// Git, whatever the note was before.

let h: Harness | undefined
afterEach(async () => {
  await h?.cleanup()
  h = undefined
})

const SECRET = 'quokkas sleep at noon'
const NOTE = `Memory/builder/${WORK}.md`
const kept = 'Ships on Fridays'

const nowhere = (at: Harness, text: string) => {
  expect(filesWith(at.dir, text)).toEqual([])
  expect(gitHolds(at.vault.vault, text)).toBe(false)
  expect(at.vault.search(text, 20).filter(({ snippet }) => snippet.includes('quokka'))).toEqual([])
  for (const { name } of at.db.sqlite
    .prepare("SELECT name FROM sqlite_schema WHERE type = 'table'")
    .all() as { name: string }[])
    expect(
      JSON.stringify(at.db.sqlite.prepare(`SELECT * FROM "${name}"`).all()),
      name,
    ).not.toContain(text)
}

const step = fc.constantFrom(
  ...([
    'edit',
    'outside',
    'move out and in',
    'copy in Knowledge',
    'other agent',
    'restart',
  ] as const),
)

test('whatever a note was before, forgetting it or a line of it leaves its text nowhere', async () => {
  await fc.assert(
    fc.asyncProperty(
      fc.array(step, { maxLength: 4 }),
      fc.boolean(),
      fc.boolean(),
      async (steps, wholeNote, bornInKnowledge) => {
        h = await memoryWorld()
        const world = h
        const { db } = world
        let { vault } = world
        let at = NOTE
        const root = vault.vault
        const move = async (to: string) => {
          await vault.moveNote(at, to, true)
          at = to
        }
        if (bornInKnowledge) {
          at = 'Plans/old.md'
          await vault.writeNote(at, { body: `- ${kept}\n- ${SECRET}\n`, etag: null })
          await vault.writeNote('Plans/other.md', { body: 'See [[old]].\n', etag: null })
          await move('Memory/builder/old.md')
        } else {
          await tell(h, kept)
          await tell(h, SECRET)
        }
        for (const [n, what] of steps.entries())
          if (what === 'edit') {
            const note = await vault.readNote(at)
            await vault.writeNote(at, { body: `${note.body}- more ${n}\n`, etag: note.etag })
          } else if (what === 'outside') {
            fs.appendFileSync(path.join(root, at), `- from an editor ${n}\n`)
            await vault.scanNow()
          } else if (what === 'move out and in') {
            await move(`Shared ${n}.md`)
            await move(`Memory/builder/back ${n}.md`)
          } else if (what === 'other agent') await move(`Memory/reviewer/theirs ${n}.md`)
          else if (what === 'copy in Knowledge') {
            await vault.writeNote(`copy ${n}.md`, { body: `${SECRET} ${n}\n`, etag: null })
            await vault.deleteNote(`copy ${n}.md`)
            execFileSync('git', ['-C', root, 'gc', '-q'])
          } else {
            await reopen(world)
            vault = world.vault
          }
        if (wholeNote) expect(await vault.forgetNote(at)).toEqual({ path: at, inGit: false })
        else expect(await vault.forgetFact(at, hashOfFact(SECRET), 'you')).toBe(true)
        // Another note that says these words is another note, and Git keeps what was in it.
        const others = steps.includes('copy in Knowledge')
        if (others) {
          expect(filesWith(root, SECRET)).toEqual([])
          for (const { commit } of await vault.history(at).catch(() => []))
            expect((await vault.version(at, commit)).body).not.toContain(SECRET)
        } else nowhere(h, SECRET)
        expect(fs.existsSync(path.join(root, at))).toBe(!wholeNote)
        if (!wholeNote)
          expect(
            lookAt(h, at.split('/')[1]!)!
              .files.map(({ body }) => body)
              .join(),
          ).toContain(kept)
        // Git is whole, and what stays there stays.
        execFileSync('git', ['-C', root, 'fsck', '--strict'], { stdio: 'pipe' })
        if (bornInKnowledge)
          expect((await vault.history('Plans/other.md')).length).toBeGreaterThan(0)
        expect(db.sqlite.prepare('SELECT * FROM memory_forgets').all()).toEqual([])
        await h.cleanup()
        h = undefined
      },
    ),
    { numRuns: 25 },
  )
}, 120_000)

test('a stop after the database let go: the next start ends it, and the text never comes back', async () => {
  for (const whole of [true, false]) {
    h = await memoryWorld()
    await tell(h, kept)
    await tell(h, SECRET)
    const { vault } = h
    const runtime = vault as unknown as { finishForget(row: unknown): Promise<void> }
    const finish = runtime.finishForget.bind(vault)
    runtime.finishForget = () => Promise.reject(new Error('Score stops here'))
    if (whole) await vault.forgetNote(NOTE)
    else await vault.forgetFact(NOTE, hashOfFact(SECRET), 'you')
    expect(fs.readFileSync(path.join(vault.vault, NOTE), 'utf8')).toContain(SECRET)
    runtime.finishForget = finish
    await reopen(h)
    nowhere(h, SECRET)
    expect(fs.existsSync(path.join(h.vaultDir, NOTE))).toBe(!whole)
    await h.cleanup()
    h = undefined
  }
}, 60_000)
