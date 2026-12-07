import fc from 'fast-check'
import { expect, test } from 'vitest'
import { headSeq } from '../../src/hub/index.ts'
import type { StreamEvent } from '@score/contract'
import type { DomainEventDraft, Observation } from '../../src/hub/index.ts'
import { persistedEvents, setupIngestTest, type IngestTestState } from './ingest-helpers.ts'

const state = {} as IngestTestState
setupIngestTest(state)

const events = (identity: string, count: number): DomainEventDraft[] =>
  Array.from({ length: count }, (_, index) => ({
    type: 'message.completed',
    data: { messageId: `${identity}-${index}`, roomId: 'room' },
  }))

const plain = (identity: string, count: number): Observation => ({
  source: 'score',
  identity,
  apply: () => events(identity, count),
})

let run = 0
const batches = fc.array(
  fc.tuple(fc.constantFrom('a', 'b', 'c', 'd'), fc.integer({ min: 0, max: 3 })),
  {
    minLength: 1,
    maxLength: 12,
  },
)

// PROPERTY-TESTED: sequential and concurrent submissions, with repeated identities.
for (const concurrent of [false, true]) {
  test(`${concurrent ? 'concurrent' : 'sequential'} submissions: seqs are 1,2,3.. in commit order, each event reaches the listener once and in order, a repeated identity adds nothing`, async () => {
    const seen: number[] = []
    state.ingest.onCommitted((committed) => {
      for (const event of committed) seen.push(event.seq)
    })
    await fc.assert(
      fc.asyncProperty(batches, async (batch) => {
        const prefix = `r${run++}-`
        const before = state.db.read((sqlite) => headSeq(sqlite))
        seen.length = 0
        const submit = (item: [string, number]) =>
          state.ingest.submit(plain(prefix + item[0], item[1]))
        const results = concurrent
          ? await Promise.all(batch.map(submit))
          : await batch.reduce<Promise<Awaited<ReturnType<typeof submit>>[]>>(
              async (previous, item) => [...(await previous), await submit(item)],
              Promise.resolve([]),
            )
        await state.ingest.flushListeners()
        const firstSeen = new Map<string, number>()
        for (const [id, count] of batch) if (!firstSeen.has(id)) firstSeen.set(id, count)
        const expected = [...firstSeen.values()].reduce((sum, count) => sum + count, 0)
        const stored: StreamEvent[] = persistedEvents().filter((event) => event.seq > before)
        expect(stored.map((event) => event.seq)).toEqual(
          Array.from({ length: expected }, (_, index) => before + index + 1),
        )
        expect(seen).toEqual(stored.map((event) => event.seq))
        expect(results.filter((result) => result.status === 'duplicate')).toHaveLength(
          batch.length - firstSeen.size,
        )
        for (const result of results) {
          if (result.status === 'applied') {
            expect(result.seqs).toEqual([...result.seqs].sort((a, b) => a - b))
          }
        }
        expect(state.db.read((sqlite) => headSeq(sqlite))).toBe(before + expected)
      }),
      { numRuns: 25 },
    )
  })
}
