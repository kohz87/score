import fc from 'fast-check'
import { expect, test } from 'vitest'
import type { Ingest } from '../../src/hub/ingest.ts'
import { createTurnStore } from '../../src/runtimes/score/turn-store.ts'
import { copyOf, engineOn, engineSuite, rows, turnFor } from './engine-helpers.ts'
import { FakeClock } from './loop-helpers.ts'

engineSuite()

/** The chat calls a reply stalled when nothing moved for this long (`STALL_AFTER_MS` in the web's `stall.ts`). */
const STALLED_MS = 60_000

test('a model that goes on thinking never looks stalled, also after the part of it that is kept', async () => {
  const made = copyOf()
  const { db } = made
  const { engine } = engineOn(made, { scripts: () => [{ hang: true }] })
  const { runId } = await engine.startRun(turnFor(db))
  const [message] = rows(db, 'SELECT message_id FROM message_runs WHERE run_id = ?', runId)
  const id = String(message!['message_id'])
  const START = Date.parse('2030-01-01T00:00:00.000Z')

  await fc.assert(
    fc.asyncProperty(
      fc.array(fc.integer({ min: 1, max: 40_000 }), { minLength: 5, maxLength: 30 }),
      fc.constantFrom('hm ', 'hm'),
      async (gaps, word) => {
        const clock = new FakeClock()
        clock.time = START
        db.sqlite.prepare('UPDATE messages SET progress_at = NULL WHERE id = ?').run(id)
        let writes = 0
        const ingest = {
          submit: (({ apply }: Parameters<Ingest['submit']>[0]) => {
            writes++
            apply({ sqlite: db.sqlite, now: new Date(clock.time).toISOString() })
            return Promise.resolve()
          }) as unknown as Ingest['submit'],
        }
        const store = createTurnStore(
          { db, ingest, clock, priceCall: () => ({ kind: 'unknown' }), onError: () => {} },
          { agentId: 'builder', sessionId: 's', runId, turnId: 't' },
        )
        await store.think(word.repeat(16 * 1024))
        writes = 0
        for (const gap of gaps) {
          clock.time += gap
          await store.think(word)
          const at = String(rows(db, 'SELECT progress_at FROM messages WHERE id = ?', id)[0]!['progress_at']) // prettier-ignore
          expect(clock.time - Date.parse(at)).toBeLessThan(STALLED_MS / 2)
        }
        // And it doesn't write for each piece.
        expect(writes).toBeLessThanOrEqual(gaps.reduce((sum, gap) => sum + gap, 0) / 5000)
        await store.close()
      },
    ),
    { numRuns: 40 },
  )
  await engine.close()
})
