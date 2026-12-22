import fc from 'fast-check'
import { expect, test } from 'vitest'
import { fitHistory, historyBytes } from '../../src/runtimes/score/context.ts'
import { addEntry, liveEntries, upsertSession } from '../../src/runtimes/score/transcript.ts'
import { storeRun } from '../engines/engines-helpers.ts'
import { AT, copyOf, engineSuite, rows } from './engine-helpers.ts'
import { MemoryStore, finish, play, say, targets } from './loop-helpers.ts'

engineSuite()

const SESSION = { agentId: 'builder', sessionId: 's' }

/** A session with these turns, oldest first, and the run whose turn comes after them. */
function chat() {
  const { db } = copyOf()
  const { sqlite } = db
  const jobId = String(rows(db, "SELECT id FROM jobs WHERE room_id = 'direct-builder'")[0]!['id'])
  upsertSession(sqlite, { ...SESSION, roomId: 'direct-builder', jobId }, AT)
  storeRun(db, 'sr_old', 'builder', 'score')
  storeRun(db, 'sr_now', 'builder', 'score')
  const add = (runId: string, turnId: string, role: 'user' | 'assistant', text: string) =>
    addEntry(sqlite, { ...SESSION, runId, turnId, role, text }, AT)
  return {
    db,
    read: (maxBytes: number | null) => liveEntries(sqlite, SESSION, 'sr_now', maxBytes),
    fill(turns: { said: string; reply: string | null }[]) {
      sqlite.exec('DELETE FROM score_entries')
      for (const [i, { said, reply }] of turns.entries()) {
        add('sr_old', `t${i}`, 'user', said)
        if (reply !== null) add('sr_old', `t${i}`, 'assistant', reply)
      }
      add('sr_now', 'now', 'user', 'and now?')
    },
  }
}

test('reading only the newest turns gives the same request, and counts the same turns as left out', () => {
  const { read, fill } = chat()
  const text = fc.string({ unit: 'grapheme', maxLength: 40 })
  const windows = fc.array(fc.option(fc.integer({ min: 1, max: 200 }), { freq: 8 }), {
    minLength: 1,
    maxLength: 4,
  })
  let cut = 0
  fc.assert(
    fc.property(
      fc.array(fc.record({ said: text, reply: fc.option(text) }), { maxLength: 8 }),
      windows,
      fc.constantFrom('none' as const, 'half' as const),
      (turns, windowsOfTurn, drop) => {
        fill(turns)
        const all = read(null)
        expect(all.olderTurns).toBe(0)
        const some = read(historyBytes(windowsOfTurn.map((windowTokens) => ({ windowTokens }))))
        if (some.olderTurns > 0) cut++
        for (const windowTokens of windowsOfTurn) {
          const rest = { system: 'Be brief.', input: 'x', windowTokens, maxOutputTokens: 1, drop }
          const whole = fitHistory({ ...rest, history: all.entries })
          const read = fitHistory({ ...rest, history: some.entries })
          expect({ ...read, leftOutTurns: some.olderTurns + read.leftOutTurns }).toEqual(whole)
        }
      },
    ),
    { numRuns: 300 },
  )
  expect(cut).toBeGreaterThan(20)
})

test('the text of older turns isn’t even read', () => {
  const { db, read, fill } = chat()
  fill(Array.from({ length: 6 }, (_, i) => ({ said: `question ${i}`, reply: `answer ${i}` })))
  // Reading one of these throws: it isn't what an entry holds.
  db.sqlite.exec("UPDATE score_entries SET parts = '7' WHERE turn_id IN ('t0', 't1', 't2')")
  expect(() => read(null)).toThrow()
  expect(read(50)).toMatchObject({ entries: [{ turnId: 't4' }, {}, {}, {}], olderTurns: 4 })
})

test('the loop asks once, for its largest window, and says how many turns were left out', async () => {
  const asked: (number | null)[] = []
  const store = () => {
    const made = new MemoryStore({ olderTurns: 5 })
    const history = made.history.bind(made)
    return Object.assign(made, {
      history: (maxBytes: number | null) => {
        asked.push(maxBytes)
        return history()
      },
    })
  }
  const run = (...windows: (number | null)[]) =>
    play([[{ fail: 'model_unavailable' }], [say('Hi.'), finish()]], {
      store: store(),
      spec: { targets: targets(...windows) },
    })
  expect((await run(1000, 8000)).end).toMatchObject({ status: 'completed', leftOutTurns: 5 })
  await run(1000, null)
  expect(asked).toEqual([8000 * 0.8 * 3, null])
})
