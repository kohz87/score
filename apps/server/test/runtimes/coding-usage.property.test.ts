import fc from 'fast-check'
import { readFileSync } from 'node:fs'
import { expect, test } from 'vitest'
import { antigravityCounts } from '../../src/runtimes/coding/antigravity-usage.ts'
import { claudeCounts } from '../../src/runtimes/coding/claude-usage.ts'
import '../helpers/fast-check-seed.ts'

// RT.U1-36: what the programs say of their tokens, in one form: `input` is all of it, the cached share included.

const n = fc.nat(1_000_000)
const usage = fc.record({
  ...{ inputTokens: n, outputTokens: n, cacheReadInputTokens: n, cacheCreationInputTokens: n },
})

test('U36-j: every model Claude Code used is counted, sub-agents too, and nothing twice', () => {
  const one = fc.record({
    key: fc.string({ minLength: 1, maxLength: 9 }),
    usage,
    main: fc.boolean(),
  })
  fc.assert(
    fc.property(
      fc.uniqueArray(one, { minLength: 1, maxLength: 5, selector: ({ key }) => key }),
      (all) => {
        const modelUsage = Object.fromEntries(
          all.map(({ key, usage: said, main }) => [
            key,
            { ...said, ...(main ? { canonicalModel: 'example-main' } : {}) },
          ]),
        )
        fc.pre(Object.keys(modelUsage).length === all.length)
        const { counts } = claudeCounts({
          modelUsage,
          usage: { input_tokens: 1, output_tokens: 1 },
        })
        const sum = (of: (value: (typeof all)[number]['usage']) => number) =>
          all.reduce((total, each) => total + of(each.usage), 0)
        const total = (of: 'input' | 'cached' | 'output') =>
          counts!.reduce((whole, each) => whole + each[of]!, 0)
        expect(total('output')).toBe(sum((each) => each.outputTokens))
        expect(total('cached')).toBe(sum((each) => each.cacheReadInputTokens))
        expect(total('input')).toBe(
          sum(
            (each) => each.inputTokens + each.cacheReadInputTokens + each.cacheCreationInputTokens,
          ),
        )
        expect(new Set(counts!.map(({ model }) => model)).size).toBe(counts!.length)
      },
    ),
  )
})

test('the capture of a turn with a sub-agent: its tokens are in the count, which `usage` leaves out', () => {
  const lines = readFileSync(
    new URL('../fixtures/coding/claude-subagent.jsonl', import.meta.url),
    'utf8',
  ).split('\n')
  const result = lines
    .filter(Boolean)
    .map((line) => JSON.parse(line))
    .find(({ type }) => type === 'result')
  const total = (from: Parameters<typeof claudeCounts>[0]) =>
    claudeCounts(from).counts!.reduce((whole, { output }) => whole + output, 0)
  expect(total(result)).toBeGreaterThan(total({ usage: result.usage }))
})

test('without tokens by model: those of the turn, and a cached share only when it was said', () => {
  const usageOf = { input_tokens: 10, output_tokens: 3 }
  expect(claudeCounts({ usage: usageOf, modelUsage: { broken: 1 } })).toEqual({
    counts: [{ model: null, input: 10, cached: null, cacheWrite: null, output: 3 }],
  })
  expect(claudeCounts({ usage: { ...usageOf, cache_read_input_tokens: 90 } })).toEqual({
    counts: [{ model: null, input: 100, cached: 90, cacheWrite: 0, output: 3 }],
  })
  expect(claudeCounts({})).toEqual({})
})

test('Antigravity: the cached share is part of the input, also where the program counts it apart', () => {
  const said = { input_tokens: 100, output_tokens: 7, cache_read_tokens: 40 }
  const count = { model: null, cacheWrite: 0, output: 7, cached: 40 }
  expect(antigravityCounts({ ...said, total_tokens: 107 }).counts).toEqual([
    { ...count, input: 100 },
  ])
  expect(antigravityCounts({ ...said, total_tokens: 147 }).counts).toEqual([
    { ...count, input: 140 },
  ])
  expect(antigravityCounts({ ...said, cache_read_tokens: 'many' }).counts).toEqual([
    { ...count, input: 100, cached: null, cacheWrite: null },
  ])
  expect(antigravityCounts({ input_tokens: 3 })).toEqual({})
})
