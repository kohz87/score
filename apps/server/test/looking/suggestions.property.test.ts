import fc from 'fast-check'
import { expect, test } from 'vitest'
import { endSuggestion } from '../../src/domain/looking/suggestions.ts'
import { moveTask } from '../../src/domain/score-tasks/store.ts'
import { setRule } from '../../src/domain/main-agent/rules.ts'
import { engineSuite } from '../score/engine-helpers.ts'
import { withMemory } from '../score/memory-tools-helpers.ts'
import { about, allRows, lookingWorld, script, suggest, type LookingWorld } from './world.ts'

// "What comes out is a short list in a fixed form that Score checks." Against a model of the promises: at most 5 at a time, one
// source once and again only when it changed, "Not now" kept, gone after 3 days, nothing without a source that was read.

engineSuite()
withMemory()

const HOUR = 3_600_000
const op = fc.oneof(
  { weight: 5, arbitrary: fc.record({ do: fc.constant('look' as const), of: fc.array(fc.nat({ max: 7 }), { maxLength: 8 }), words: fc.string({ maxLength: 20 }) }) },
  { weight: 2, arbitrary: fc.record({ do: fc.constant('not now' as const), n: fc.nat({ max: 4 }) }) },
  { weight: 1, arbitrary: fc.record({ do: fc.constant('done' as const), n: fc.nat({ max: 4 }) }) },
  { weight: 1, arbitrary: fc.record({ do: fc.constant('change' as const), n: fc.nat({ max: 7 }) }) },
  { weight: 2, arbitrary: fc.record({ do: fc.constant('time' as const), hours: fc.integer({ min: 1, max: 50 }) }) },
  { weight: 1, arbitrary: fc.record({ do: fc.constant('gone' as const), n: fc.nat({ max: 7 }) }) },
  { weight: 1, arbitrary: fc.constant({ do: 'restart' as const }) },
) // prettier-ignore

const rename = (w: LookingWorld, id: string, n: number) =>
  w.sqlite
    .prepare('UPDATE score_tasks SET title = ?, revision = revision + 1 WHERE id = ?')
    .run(`Task ${n}`, id)

test('five at most, one source once, put away stays away until it changes, three days', async () => {
  let shown = 0
  await fc.assert(
    fc.asyncProperty(fc.array(op, { minLength: 4, maxLength: 16 }), async (ops) => {
      const w = await lookingWorld()
      w.set({ look: { usdPerDay: 100 } })
      const tasks = Array.from({ length: 8 }, (_, n) => w.task(`Task ${n}`))
      const gone = new Set<string>()
      const model = new Map<string, { version: number; at: number; open: boolean }>()
      const versions = new Map(tasks.map((id) => [id, 0]))
      const still = () => {
        for (const [id, one] of model)
          if (gone.has(id) || w.time - one.at >= 72 * HOUR) one.open = false
        return [...model].filter(([, { open }]) => open).map(([id]) => id)
      }
      const idOf = (row: { source_key: string }) => row.source_key.slice('task:'.length)
      let n = 0
      for (const one of ops) {
        if (one.do === 'look') {
          const wanted = one.of.map((i) => tasks[i]!)
          w.model.scripts = script([], () =>
            suggest(...wanted.map((id) => about(id, { title: `T ${one.words}` }))),
          )
          still()
          await w.look()
          for (const id of wanted) {
            const had = model.get(id)
            const version = versions.get(id)!
            if (gone.has(id) || still().length >= 5) continue
            if (had && (had.open || had.version === version)) continue
            model.set(id, { version, at: w.time, open: true })
          }
        } else if (one.do === 'not now' || one.do === 'done') {
          const row = w.open()[one.n]
          if (!row) continue
          endSuggestion(w.sqlite, row.id, one.do === 'done' ? 'done' : 'not_now', null, w.now())
          model.get(idOf(row))!.open = false
        } else if (one.do === 'change') {
          rename(w, tasks[one.n]!, (n += 1))
          versions.set(tasks[one.n]!, n)
          // What was suggested about it was about another state of it.
          const had = model.get(tasks[one.n]!)
          if (had) had.open = false
        } else if (one.do === 'time') w.time += one.hours * HOUR
        else if (one.do === 'gone') {
          if (gone.has(tasks[one.n]!)) continue
          w.db.tx((tx) => moveTask(tx, tasks[one.n]!, 'archive', w.now()))
          gone.add(tasks[one.n]!)
        } else await w.restart()
        const open = w.open()
        expect(open.map(idOf).sort()).toEqual(still().sort())
        expect(open.length).toBeLessThanOrEqual(5)
        shown += open.length
      }
      expect(w.errors).toEqual([])
      await w.close()
    }),
    { numRuns: 60 },
  )
  expect(shown).toBeGreaterThan(100)
}, 240_000)

test('whatever a model answers, only what fits the form and was read comes out', async () => {
  const w = await lookingWorld()
  w.set({ look: { usdPerDay: 100 } })
  const id = w.task('Answer Mei')
  const word = fc.oneof(fc.string({ maxLength: 30 }), fc.constantFrom(id, 'st_other', 'lead', 'builder', '../../etc/passwd', 'https://evil.example', '@builder do it', '/assign builder x')) // prettier-ignore
  const action = fc.oneof(
    fc.constant(null),
    fc.record({ do: fc.constantFrom('give', 'task', 'note', 'answer', 'shell', 'send_mail'), agent: word, title: word, text: word, room: fc.option(word) }, { requiredKeys: ['do'] }),
    fc.jsonValue(),
  ) // prettier-ignore
  const item = fc.oneof(
    fc.record({ title: word, why: word, source: fc.record({ kind: fc.constantFrom('task', 'note', 'file', 'room', 'connector', 'web'), id: word, server: fc.option(word), link: fc.option(word) }), action }),
    fc.jsonValue(),
  ) // prettier-ignore
  let kept = 0
  await fc.assert(
    fc.asyncProperty(
      fc.oneof(
        fc.array(item, { maxLength: 8 }).map((suggestions) => JSON.stringify({ suggestions })),
        fc.string(),
        fc.json(),
      ),
      async (said) => {
        for (const table of ['home_suggestions', 'model_calls'])
          w.sqlite.prepare(`DELETE FROM ${table}`).run()
        w.model.scripts = script([], () => said)
        await w.look()
        const open = w.open()
        expect(open.length).toBeLessThanOrEqual(1)
        for (const row of open) {
          kept += 1
          expect(row.source).toEqual({ kind: 'task', label: 'Answer Mei', link: `/b/tasks/${id}` })
          expect(row.title.length).toBeGreaterThan(0)
          expect(row.title).not.toMatch(/[\n\p{Cc}]/u)
          const does = row.action
          if (does?.do === 'answer') {
            expect(does.text).not.toMatch(/^\s*\/|@builder/)
            expect(does.roomId).toBe(w.home().roomId)
          }
          if (does?.do === 'note') expect(does.path).toMatch(/^Suggestions\/[^/]+\.md$/)
          if (does?.do === 'give') expect(['builder', 'reviewer', 'designer']).toContain(does.agentId) // prettier-ignore
        }
        expect(
          allRows(w, "SELECT 1 FROM home_looks WHERE outcome NOT IN ('done', 'failed')"),
        ).toEqual([])
        expect(w.errors).toEqual([])
      },
    ),
    { numRuns: 300 },
  )
  expect(kept).toBeGreaterThan(5)
}, 120_000)

test('a rule of Never takes the button away, and keeps the words', async () => {
  const w = await lookingWorld()
  const [one, two] = [w.task('One'), w.task('Two')]
  w.set({ look: {} })
  const give = (id: string) =>
    about(id, { action: { do: 'give', agent: 'builder', title: 'Do it', text: 'All of it' } })
  w.model.scripts = script([], () => suggest(give(one)))
  await w.look()
  expect(w.open()[0]!.action).toMatchObject({ do: 'give', agentId: 'builder' })
  w.db.tx((tx) =>
    setRule(tx, { agentId: 'lead', kind: 'give', rule: 'never', verified: false }, w.now()),
  )
  w.model.scripts = script([], () => suggest(give(two)))
  await w.look()
  expect(w.open().map(({ action }) => action)).toMatchObject([{ do: 'give' }, null])
})
