import { expect, test } from 'vitest'
import { estimateTokens } from '../../src/runtimes/score/context.ts'
import type { TurnTools } from '../../src/runtimes/score/types.ts'
import { answers, hasSummary, isSummary, past, summaryOf } from './compaction-helpers.ts'
import { MemoryStore, play, targets } from './loop-helpers.ts'

// The tools go with every request, so they fill the window like any text (finding 8 of the review of RT.R3).

const toolsOf = (bytes: number): TurnTools => ({
  offer: () => ({
    specs: [{ name: 'big', description: 'x'.repeat(bytes), parameters: { type: 'object' } }],
    run: () => Promise.reject(new Error('No call was asked for')),
  }),
})
const WINDOW = 8000
/** Four short turns: far less than the window by themselves. */
const turns = () => new MemoryStore({ entries: past(4, 3000) })

test('large tool lists count against the window: the history is made shorter before the vendor refuses', async () => {
  const run = (tools?: TurnTools) =>
    play((request) => (isSummary(request) ? answers(summaryOf(request)) : answers('Fine.')), {
      ...{ store: turns(), spec: { targets: targets(WINDOW) } },
      ...(tools ? { tools } : {}),
    })
  const without = await run()
  expect(without.fake.requests.map(isSummary)).toEqual([false])
  expect(without.fake.requests[0]!.messages).toHaveLength(9)

  const withTools = await run(toolsOf(12_000))
  expect(withTools.end).toMatchObject({ status: 'completed' })
  const own = withTools.fake.requests.filter((request) => !isSummary(request))
  expect(own).toHaveLength(1)
  expect(own[0]!.messages.length < 9 || hasSummary(own[0]!)).toBe(true)
  const { system, messages, tools } = own[0]!
  const bytes = Buffer.byteLength(JSON.stringify([system, messages, tools]))
  expect(estimateTokens(bytes)).toBeLessThan(WINDOW)
})
