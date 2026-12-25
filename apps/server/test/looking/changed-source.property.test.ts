import { randomUUID } from 'node:crypto'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import { createPresses } from '../../src/domain/looking/act.ts'
import { HttpError } from '../../src/errors.ts'
import { engineSuite } from '../score/engine-helpers.ts'
import { withMemory } from '../score/memory-tools-helpers.ts'
import { about, allRows, lookingWorld, script, suggest, type LookingWorld } from './world.ts'

// U5-1ap, U5-1aq: a suggestion counts only for the state of its source that was read, and a note is written once, wherever a
// press was cut off.

engineSuite()
withMemory()

const NOTE = { do: 'note', title: 'About Mei', text: 'What is known' }
type Over = Partial<Parameters<typeof createPresses>[0]>
const presses = (w: LookingWorld, over: Over = {}) =>
  createPresses({
    ...{ db: w.db, ingest: w.ingest, vault: w.vault, clock: () => w.time },
    post: () => Promise.resolve(),
    ...over,
  })
async function suggested(w: LookingWorld, action: object | null = null) {
  const id = w.task(`Mei ${randomUUID()}`)
  w.model.scripts = script([], () => suggest(about(id, { action })))
  await w.look()
  return { id, row: w.open().at(-1)! }
}
const why = async (press: Promise<unknown>) => {
  const error: unknown = await press.then(
    () => null,
    (reason: unknown) => reason,
  )
  return error instanceof HttpError ? [error.code, error.message] : error
}
const change = (w: LookingWorld, id: string, status = 'todo') =>
  w.sqlite
    .prepare(
      "UPDATE score_tasks SET title = 'Don’t call Mei', status = ?, completed_at = ?, revision = revision + 1 WHERE id = ?",
    ) // prettier-ignore
    .run(status, status === 'done' ? w.now() : null, id)

test('U5-1ap: when the source changes the suggestion closes, and a press that crosses it says so and does nothing', async () => {
  const w = await lookingWorld()
  w.set({ look: { usdPerDay: 100 } })
  const press = presses(w)
  const give = { do: 'give', agent: 'builder', title: 'Call Mei now', text: 'Call' }
  await fc.assert(
    fc.asyncProperty(
      fc.constantFrom(give, NOTE, { ...give, do: 'task' }),
      fc.constantFrom('todo', 'done'),
      fc.boolean(),
      fc.constantFrom('go' as const, 'not_now' as const),
      async (action, status, ticked, kind) => {
        w.sqlite.prepare('DELETE FROM home_suggestions').run()
        const { id, row } = await suggested(w, action)
        expect(row.action).not.toBeNull()
        change(w, id, status)
        expect(w.open()).toEqual([])
        if (ticked) await w.tick()
        const state = () => allRows(w, 'SELECT state, link FROM home_suggestions')
        expect(state()).toEqual([{ state: ticked ? 'over' : 'open', link: null }])
        expect(await why(press(row.id, { do: kind }))).toEqual(['changed', 'This has changed since. Look again.']) // prettier-ignore
        expect(allRows(w, "SELECT 1 FROM score_tasks WHERE title = 'Call Mei now'")).toEqual([])
        expect(allRows(w, "SELECT 1 FROM knowledge_notes WHERE path LIKE 'Suggestions/%'")).toEqual([]) // prettier-ignore
        // About it as it is now something may be suggested, at once.
        w.model.scripts = script([], () => suggest(about(id, { title: 'Again' })))
        await w.look()
        expect(w.open()).toHaveLength(status === 'done' ? 0 : 1)
      },
    ),
    { numRuns: 40 },
  )
  // A source that is gone is gone, and so is what isn't there or was done.
  const { id, row } = await suggested(w)
  w.sqlite.prepare("UPDATE score_tasks SET status = 'archived' WHERE id = ?").run(id)
  expect((await why(press(row.id, { do: 'not_now' })) as string[])[0]).toBe('gone')
  expect((await why(press('sg_x', { do: 'not_now' })) as string[])[0]).toBe('gone')
  expect(w.errors).toEqual([])
}, 60_000) // prettier-ignore

test('U5-1ap: what changes while it is being read is not suggested', async () => {
  const w = await lookingWorld()
  const [one, two] = [w.task('One'), w.task('Two')]
  w.set({ look: {} })
  w.model.scripts = script([], () => suggest(about(one), about(two)))
  w.held.onStream = () => void change(w, one)
  await w.look()
  expect(w.open()).toMatchObject([{ source_key: `task:${two}` }])
})

/** Ends at one of the places where a process can end. */
const cuts = ['before the file', 'after the file', 'before the end', 'none'] as const
test('U5-1aq: a note is there once, however often a press was cut off', async () => {
  const w = await lookingWorld()
  w.set({ look: { usdPerDay: 100 } })
  const vault = w.vault!
  let n = 0
  await fc.assert(
    fc.asyncProperty(
      fc.array(fc.constantFrom(...cuts), { maxLength: 3 }),
      fc.boolean(),
      async (all, outside) => {
        // Each its own name and text: with either a note keeps the mark of an earlier one.
        const title = `About Mei ${(n += 1)}a`
        w.sqlite.prepare('DELETE FROM home_suggestions').run()
        w.sqlite.prepare("DELETE FROM outside_words WHERE kind = 'note'").run()
        const { row } = await suggested(w, { ...NOTE, title, text: title })
        if (outside) w.sqlite.prepare('UPDATE home_suggestions SET outside = 1').run()
        const [shown] = w.open()
        const { digestOf } = await import('../../src/domain/looking/suggestions.ts')
        const request = { do: 'go', seen: digestOf(shown!.action!) } as const
        const end = new Error('The process ended')
        let done = false
        for (const cut of [...all, 'none' as const]) {
          const writeNote: typeof vault.writeNote = async (...args) => {
            if (cut === 'before the file') throw end
            const written = await vault.writeNote(...args)
            if (cut === 'after the file') throw end
            return written
          }
          const ingest = cut === 'before the end' ? { submit: () => Promise.reject(end) } : w.ingest
          const answer = presses(w, { vault: { writeNote }, ingest })(row.id, request)
          if (done) expect(((await why(answer)) as string[])[0]).toBe('gone')
          else if (cut === 'none') {
            expect(await answer).toMatchObject({ link: `/b/knowledge?note=${encodeURIComponent(`Suggestions/${title}.md`)}` }) // prettier-ignore
            done = true
          } else await expect(answer).rejects.toBe(end)
        }
        expect(allRows(w, `SELECT path FROM knowledge_notes WHERE path LIKE 'Suggestions/${title}%'`)).toEqual([{ path: `Suggestions/${title}.md` }]) // prettier-ignore
        expect(allRows(w, "SELECT id FROM outside_words WHERE kind = 'note'")).toEqual(outside ? [{ id: `Suggestions/${title}.md` }] : []) // prettier-ignore
      },
    ),
    { numRuns: 25 },
  )
}, 60_000)

test('U5-1aq: a note that somebody else wrote under that name meanwhile isn’t taken for it', async () => {
  const w = await lookingWorld()
  w.set({ look: {} })
  const { row } = await suggested(w, NOTE)
  const end = new Error('The process ended')
  const cut = presses(w, { vault: { writeNote: () => Promise.reject(end) } })
  await expect(cut(row.id, { do: 'go' })).rejects.toBe(end)
  await w.vault!.writeNote('Suggestions/About Mei.md', { body: 'Mine', etag: null })
  expect(await presses(w)(row.id, { do: 'go' })).toMatchObject({ link: '/b/knowledge?note=Suggestions%2FAbout%20Mei%202.md' }) // prettier-ignore
})
