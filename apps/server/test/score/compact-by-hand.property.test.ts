import fc from 'fast-check'
import { expect, test } from 'vitest'
import { handChat } from './compact-by-hand-helpers.ts'
import { engineSuite, rows } from './engine-helpers.ts'

engineSuite()

type Act =
  | { do: 'talk'; turns: number }
  | { do: 'compact'; keep: number }
  | { do: 'play' }
  | { do: 'undo'; pick: number }
const any = fc.array(
  fc.oneof(
    {
      weight: 4,
      arbitrary: fc.record({
        do: fc.constant('talk' as const),
        turns: fc.integer({ min: 1, max: 4 }),
      }),
    },
    {
      weight: 4,
      arbitrary: fc.record({
        do: fc.constant('compact' as const),
        keep: fc.integer({ min: 1, max: 4 }),
      }),
    },
    { weight: 2, arbitrary: fc.record({ do: fc.constant('play' as const) }) },
    { weight: 3, arbitrary: fc.record({ do: fc.constant('undo' as const), pick: fc.nat(100) }) },
  ),
  { maxLength: 6 },
)
/** Enough for a summary, whatever came before, and a way back past it or not. */
const stretch = fc.nat(100).map((pick): Act[] => [
  { do: 'talk', turns: 4 },
  { do: 'compact', keep: 1 },
  { do: 'undo', pick },
])
const acts = fc.tuple(any, stretch, any, stretch).map((parts) => parts.flat())

test('R4-4b: summaries by hand are never counted as turns, and going back before one gives the old text back', async () => {
  const seen = { stored: 0, undone: 0 }
  await fc.assert(
    fc.asyncProperty(acts, async (script) => {
      const made = handChat()
      const { chat, db } = made
      await made.talk(3)
      let next = 100
      /** Each summary, with what the model got just before it and the message that came last then. */
      const kept: { last: string; read: unknown }[] = []
      for (const act of script) {
        if (act.do === 'talk') {
          await made.talk(act.turns, next)
          next += act.turns
        } else if (act.do === 'play') await made.play(`p${next++}`)
        else if (act.do === 'compact') {
          const read = chat.read()
          const last = chat.mine().at(-1)
          const { status } = await made.compact(act.keep)
          if (status !== 'compacted') expect(chat.read()).toEqual(read)
          else if (last !== undefined) {
            seen.stored += 1
            kept.push({ last, read })
          }
        } else {
          const mine = chat.mine()
          if (mine.length === 0) continue
          const id = mine[act.pick % mine.length]!
          const after = new Set(mine.slice(mine.indexOf(id)))
          // `undo` compares the turns the chat counts with the turns that were really made.
          chat.undo(id)
          const first = kept.findIndex(({ last }) => after.has(last))
          if (first === -1) continue
          seen.undone += 1
          const texts = new Set((kept[first]!.read as object[]).map((row) => JSON.stringify(row)))
          for (const row of chat.read()) expect(texts).toContain(JSON.stringify(row))
          kept.splice(first)
        }
      }
      expect(
        rows(
          db,
          'SELECT 1 FROM message_runs m JOIN runs r ON r.id = m.run_id WHERE r.score_turn_id IS NULL',
        ),
      ).toEqual([])
      expect(made.handErrors).toEqual([])
    }),
    { numRuns: 20 },
  )
  expect(seen.stored).toBeGreaterThan(10)
  expect(seen.undone).toBeGreaterThan(3)
}, 60_000)
