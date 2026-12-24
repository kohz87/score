import fs from 'node:fs'
import path from 'node:path'
import fc from 'fast-check'
import { afterEach, expect, test } from 'vitest'
import { factsOf, hashOfFact, withoutFact } from '../../src/knowledge/memory/lines.ts'
import { versionsOf } from '../../src/knowledge/memory/versions.ts'
import { hashContent } from '../../src/knowledge/note.ts'
import type { Harness } from './helpers.ts'
import '../helpers/fast-check-seed.ts'
import { filesWith, gitHolds, lookAt, memoryWorld, reopen, tell, WORK } from './memory-helpers.ts'

// RT.U2-13, 4: what is forgotten is nowhere in Score: not in the file, the versions, the index or the database's own files, whatever
// the note was before. And (U2-13j) a forgetting takes only what it was made for, whenever it ends.

let h: Harness | undefined
afterEach(async () => {
  await h?.cleanup()
  h = undefined
})

const SECRET = 'quokkas sleep at noon'
const NOTE = `Memory/builder/${WORK}.md`
const kept = 'Ships on Fridays'

const tablesWith = (at: Harness, text: string): string[] =>
  (
    at.db.sqlite.prepare("SELECT name FROM sqlite_schema WHERE type = 'table'").all() as {
      name: string
    }[]
  )
    .map(({ name }) => name)
    .filter((name) =>
      JSON.stringify(at.db.sqlite.prepare(`SELECT * FROM "${name}"`).all()).includes(text),
    )

const nowhere = (at: Harness, text: string) => {
  // Git's own files aside: what it had before stays there, and the person is told.
  expect(filesWith(at.dir, text).filter((file) => !file.includes('/.git/'))).toEqual([])
  expect(at.vault.search(text, 20).filter(({ snippet }) => snippet.includes('quokka'))).toEqual([])
  expect(tablesWith(at, text)).toEqual([])
}

const step = fc.constantFrom(
  ...(['edit', 'outside', 'move out and in', 'other agent', 'restart'] as const),
)

test('whatever a note was before, forgetting it or a line of it leaves its text nowhere in Score', async () => {
  await fc.assert(
    fc.asyncProperty(
      fc.array(step, { maxLength: 4 }),
      fc.boolean(),
      fc.boolean(),
      async (steps, wholeNote, bornInKnowledge) => {
        h = await memoryWorld()
        const world = h
        let at = NOTE
        const root = world.vaultDir
        const move = async (to: string) => {
          await world.vault.moveNote(at, to, true)
          at = to
        }
        if (bornInKnowledge) {
          at = 'Plans/old.md'
          await world.vault.writeNote(at, { body: `- ${kept}\n- ${SECRET}\n`, etag: null })
          await move('Memory/builder/old.md')
        } else {
          await tell(h, kept)
          await tell(h, SECRET)
        }
        let wasOutside = bornInKnowledge
        for (const [n, what] of steps.entries())
          if (what === 'edit') {
            const note = await world.vault.readNote(at)
            const body = `${note.body}- more ${n}\n`
            await world.vault.writeNote(at, { body, etag: note.etag })
          } else if (what === 'outside') {
            fs.appendFileSync(path.join(root, at), `- from an editor ${n}\n`)
            await world.vault.scanNow()
          } else if (what === 'move out and in') {
            await move(`Shared ${n}.md`)
            await move(`Memory/builder/back ${n}.md`)
            wasOutside = true
          } else if (what === 'other agent') await move(`Memory/reviewer/theirs ${n}.md`)
          else await reopen(world)

        // The person hears before they answer whether Git has it, and what they hear is so.
        const { git } = await world.vault.memoryKept(at)
        expect(git).toBe(wasOutside ? 'yes' : 'no')
        expect(gitHolds(root, SECRET)).toBe(wasOutside)
        if (wholeNote) await world.vault.forgetNote(at)
        else expect(await world.vault.forgetFact(at, hashOfFact(SECRET))).toBe(true)
        nowhere(h, SECRET)
        await reopen(world)
        nowhere(h, SECRET)
        expect(fs.existsSync(path.join(root, at))).toBe(!wholeNote)
        if (!wholeNote)
          expect(
            lookAt(h, at.split('/')[1]!)!.files.flatMap(({ body }) => factsOf(body)),
          ).toContain(kept)
        await h.cleanup()
        h = undefined
      },
    ),
    { numRuns: 25 },
  )
}, 120_000)

type Step =
  | { what: 'forget'; line: number | null; stop: 'no' | 'before' | 'after file' | 'fails' }
  | { what: 'write'; line: number; how: 'agent' | 'person' | 'outside' }
  | { what: 'another note' | 'delete outside' | 'round' | 'start' }

const LINES = ['one is red', 'two is green', 'three is blue']
const nth = fc.nat({ max: 2 })
const rowStep: fc.Arbitrary<Step> = fc.oneof(
  fc.record({
    ...{ what: fc.constant('forget' as const), line: fc.option(nth) },
    stop: fc.constantFrom(...(['no', 'before', 'after file', 'fails'] as const)),
  }),
  fc.record({
    ...{ what: fc.constant('write' as const), line: nth },
    how: fc.constantFrom(...(['agent', 'person', 'outside'] as const)),
  }),
  fc.record({
    what: fc.constantFrom(...(['another note', 'delete outside', 'round', 'start'] as const)),
  }),
)

interface Row {
  id: number
  line_hash: string | null
  file_hash: string
  up_to: number
  file_done: number
}
/** The parts of a forgetting that the test lets fail, or stops as a crash would. */
interface Insides {
  forgetInFile(row: Row): Promise<void>
  forgetInScore(row: Row): Promise<void>
  finishForgets(): Promise<void>
}

test('in any order of forgetting, failing, writing at the same place, starting and rounds only what was meant is gone (property-tested)', async () => {
  await fc.assert(
    fc.asyncProperty(fc.array(rowStep, { minLength: 2, maxLength: 9 }), async (steps) => {
      h = await memoryWorld()
      const world = h
      const { sqlite } = world.db
      const abs = path.join(world.vaultDir, NOTE)
      const read = () => (fs.existsSync(abs) ? fs.readFileSync(abs, 'utf8') : null)
      const rows = () =>
        sqlite.prepare('SELECT * FROM memory_forgets ORDER BY id').all() as unknown as Row[]
      const versions = () => versionsOf(sqlite, NOTE).filter(({ hash }) => hash !== '')
      const put = (text: string, add: boolean) => {
        fs.mkdirSync(path.dirname(abs), { recursive: true })
        fs.writeFileSync(abs, text, { flag: add ? 'a' : 'w' })
      }
      let made = 0

      /** What ends open rows, held against what they may take. */
      const ending = async (run: () => Promise<unknown>) => {
        const open = rows()
        let file = read()
        const theirs = new Map(versions().map(({ id, text }) => [id, text]))
        for (const row of open) {
          if (row.file_done === 0 && file !== null && hashContent(file) === row.file_hash)
            file = row.line_hash === null ? null : withoutFact(file, row.line_hash)
          for (const [id, text] of theirs)
            if (id <= row.up_to && row.line_hash === null) theirs.delete(id)
            else if (id <= row.up_to) theirs.set(id, withoutFact(text, row.line_hash!))
        }
        await run()
        expect(read()).toBe(file)
        const now = new Map(versions().map(({ id, text }) => [id, text]))
        for (const [id, text] of theirs) expect(now.get(id)).toBe(text)
        expect(rows()).toEqual([])
      }

      for (const step of steps) {
        const inside = world.vault as unknown as Insides
        if (step.what === 'write') {
          const text = LINES[step.line]!
          if (step.how === 'outside') put(`- ${text}\n`, true)
          else {
            const author = step.how === 'person' ? 'you' : { agentId: 'builder' }
            await tell(world, text, WORK, 'builder', author)
          }
          expect(factsOf(read()!)).toContain(text)
        } else if (step.what === 'forget') {
          if (read() === null) continue
          const before = read()
          const open = rows()
          const { forgetInFile, forgetInScore } = inside
          const stop = () => Promise.reject(new Error('stop'))
          let held: Row | undefined
          if (step.stop === 'fails') inside.forgetInFile = stop
          if (step.stop === 'before') inside.forgetInFile = (row) => ((held = row), stop())
          if (step.stop === 'after file') inside.forgetInScore = stop
          const hash = step.line === null ? null : hashOfFact(LINES[step.line]!)
          const done = await (
            hash === null
              ? world.vault.forgetNote(NOTE).then(() => true)
              : world.vault.forgetFact(NOTE, hash)
          ).catch(() => 'stopped' as const)
          Object.assign(inside, { forgetInFile, forgetInScore })
          // An error takes the row back; a crash at the same moment does not.
          if (step.stop === 'fails') expect([read(), rows()]).toEqual([before, open])
          if (held)
            sqlite
              .prepare(
                `INSERT INTO memory_forgets (id, path, line_hash, file_hash, up_to) VALUES (?, ?, ?, ?, ?)`,
              )
              .run(held.id, NOTE, held.line_hash, held.file_hash, held.up_to)
          if (done !== true) continue
          expect(rows()).toEqual(open)
          const left = [...versions().map(({ text }) => text), read() ?? ''].flatMap(factsOf)
          expect(left.filter((fact) => hash === null || hashOfFact(fact) === hash)).toEqual([])
        } else if (step.what === 'another note') put(`- new here ${(made += 1)}\n`, false)
        else if (step.what === 'delete outside') fs.rmSync(abs, { force: true })
        else if (step.what === 'round')
          await ending(async () => {
            await inside.finishForgets()
            await world.vault.scanNow()
          })
        else if (step.what === 'start') await ending(() => reopen(world))
      }
      await ending(() => reopen(world))
      await h.cleanup()
      h = undefined
    }),
    { numRuns: 60 },
  )
}, 240_000)
