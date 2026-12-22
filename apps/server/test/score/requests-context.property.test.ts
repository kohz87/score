import fc from 'fast-check'
import { expect, test } from 'vitest'
import { estimateTokens, fitHistory } from '../../src/runtimes/score/context.ts'
import type { Message, ToolEntry } from '../../src/runtimes/score/tool-pairs.ts'
import { turnsWithTools } from './requests-helpers.ts'

const NOTE = /^\[result left out: (\d+) bytes\]$/

const cases = turnsWithTools(4, 5).chain((turns) =>
  fc.record({
    history: fc.constant(turns.slice(0, -1).flatMap((turn) => turn.entries)),
    // The results get a size that matters.
    steps: fc.nat({ max: 300 }).map((more) =>
      turns
        .at(-1)!
        .entries.slice(1)
        .map((entry): ToolEntry => ({
          ...entry,
          ...(entry.results && {
            results: entry.results.map((r) => ({ ...r, text: r.text + 'é'.repeat(more) })),
          }),
        })),
    ),
    input: fc.string({ minLength: 1, maxLength: 30 }).map((text) => `INPUT ${text}`),
    windowTokens: fc.option(fc.integer({ min: 1, max: 4000 })),
    drop: fc.constantFrom('none' as const, 'half' as const),
  }),
)
const fit = (input: Omit<Parameters<typeof fitHistory>[0], 'maxOutputTokens' | 'system'>) =>
  fitHistory({ ...input, system: 'S', maxOutputTokens: 8192 })

const bytesOf = (messages: Message[]) =>
  messages
    .flatMap(({ parts }) => parts)
    .reduce((sum, part) => {
      if (part.kind === 'image') return sum
      const text = part.kind === 'tool_call' ? part.name + JSON.stringify(part.args) : part.text
      return sum + Buffer.byteLength(text)
    }, 0)
const resultsOf = (messages: Message[]) =>
  messages.map(({ parts }) => parts.flatMap((p) => (p.kind === 'tool_result' ? [p.text] : [])))
const noted = (messages: Message[]) =>
  resultsOf(messages)
    .flat()
    .filter((text) => NOTE.test(text))

test('a call never loses its result, and the input is always there (13 #22, tools)', () => {
  let seen = 0
  fc.assert(
    fc.property(cases, (c) => {
      const { messages, leftOutTurns, tooBig } = fit(c)
      expect(messages[0]!.role).toBe('user')
      expect(JSON.stringify(messages)).toContain(JSON.stringify(c.input).slice(1, -1))
      for (const [index, { parts }] of messages.entries()) {
        const calls = parts.flatMap((p) => (p.kind === 'tool_call' ? [p.callId] : []))
        const answers = messages[index + 1]?.parts ?? []
        if (calls.length > 0)
          expect(answers.map((p) => p.kind === 'tool_result' && p.callId)).toEqual(calls)
      }
      // Results go only when no old turn is left to go, never those of the last two steps, and the oldest first.
      const results = resultsOf(messages).filter((texts) => texts.length > 0)
      const turns = new Set(c.history.map((entry) => entry.turnId)).size
      if (noted(messages).length > 0) {
        seen += 1
        expect(leftOutTurns).toBe(turns)
        expect(
          results
            .slice(-2)
            .flat()
            .filter((text) => NOTE.test(text)),
        ).toEqual([])
        const older = results.slice(0, -2).flat()
        const last = older.findLastIndex((text) => NOTE.test(text))
        for (const text of older.slice(0, last))
          expect(NOTE.test(text) || Buffer.byteLength(text) <= 48).toBe(true)
      }
      if (c.windowTokens === null) return
      const bytes = bytesOf(messages)
      expect(tooBig || estimateTokens(bytes) <= c.windowTokens).toBe(true)
      // Over the 80% only when nothing more could go.
      if (!tooBig && estimateTokens(bytes + 1) > c.windowTokens * 0.8) {
        expect(leftOutTurns).toBe(turns)
        for (const text of results.slice(0, -2).flat())
          expect(NOTE.test(text) || Buffer.byteLength(text) <= 48).toBe(true)
      }
    }),
    { numRuns: 300 },
  )
  expect(seen).toBeGreaterThan(20)
})

test('a larger window never leaves out more turns or results (13 #22, tools)', () => {
  fc.assert(
    fc.property(cases, fc.nat({ max: 4000 }), fc.nat({ max: 2000 }), (c, small, more) => {
      const of = (windowTokens: number) =>
        fit({ ...c, windowTokens: windowTokens + 1, drop: 'none' })
      const [less, larger] = [of(small), of(small + more)]
      expect(larger.leftOutTurns).toBeLessThanOrEqual(less.leftOutTurns)
      expect(noted(larger.messages).length).toBeLessThanOrEqual(noted(less.messages).length)
    }),
    { numRuns: 200 },
  )
})

test('when the vendor says "too long" and no turn is left, the older results go; without any, it is too big', () => {
  const steps = (count: number) =>
    Array.from({ length: count }, (_, n): ToolEntry[] => [
      {
        seq: 0,
        turnId: 't',
        role: 'assistant',
        text: '',
        calls: [{ callId: 'x', name: 'shell', args: {}, started: true }],
      },
      {
        seq: 0,
        turnId: 't',
        role: 'tool',
        text: '',
        results: [{ callId: 'x', ok: true, text: `${n}`.repeat(100) }],
      },
    ]).flat()
  const half = (count: number) =>
    fit({ history: [], input: 'go', steps: steps(count), windowTokens: null, drop: 'half' })
  expect(half(2)).toMatchObject({ tooBig: true })
  const { tooBig, messages } = half(4)
  expect(tooBig).toBe(false)
  expect(resultsOf(messages).flat()).toEqual([
    '[result left out: 100 bytes]',
    '[result left out: 100 bytes]',
    '2'.repeat(100),
    '3'.repeat(100),
  ])
})

test('the tools of a request take their place in the window like the system text (R3-8i)', () => {
  let less = 0
  fc.assert(
    fc.property(cases, fc.nat({ max: 6000 }), (c, toolBytes) => {
      const rest = { ...c, maxOutputTokens: 8192 }
      const fitted = fitHistory({ ...rest, system: 'S', toolBytes })
      expect(fitted).toEqual(fitHistory({ ...rest, system: `S${'x'.repeat(toolBytes)}` }))
      if (fitted.leftOutTurns > fit(c).leftOutTurns) less += 1
      const turns = new Set(c.history.map((entry) => entry.turnId)).size
      if (c.windowTokens !== null && fitted.leftOutTurns < turns)
        expect(estimateTokens(1 + toolBytes + bytesOf(fitted.messages))).toBeLessThanOrEqual(
          c.windowTokens * 0.8,
        )
    }),
    { numRuns: 300 },
  )
  expect(less).toBeGreaterThan(20)
})
