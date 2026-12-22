import fc from 'fast-check'
import { expect, test } from 'vitest'
import { estimateTokens, fitHistory, outputLimit } from '../../src/runtimes/score/context.ts'
import type { Entry } from '../../src/runtimes/score/types.ts'

const text = fc.string({ unit: 'grapheme', maxLength: 30 })
const roles = fc.constantFrom<Entry['role'][]>(
  ['user', 'assistant'],
  ['user', 'assistant'],
  ['user'],
  ['assistant'],
)
const historyOf = fc
  .array(fc.tuple(roles, text, text), { maxLength: 8 })
  .map((turns) =>
    turns.flatMap(([kinds, a, b], t) =>
      kinds.map((role, i): Entry => ({ seq: 2 * t + i, turnId: `t${t}`, role, text: i ? b : a })),
    ),
  )
const cases = fc.record({
  system: text,
  input: text,
  history: historyOf,
  windowTokens: fc.option(fc.integer({ min: 1, max: 300 })),
  drop: fc.constantFrom('none' as const, 'half' as const),
})
const fit = (input: Omit<Parameters<typeof fitHistory>[0], 'maxOutputTokens'>) =>
  fitHistory({ ...input, maxOutputTokens: 8192 })
const turnIds = (history: Entry[]) => [...new Set(history.map((entry) => entry.turnId))]

test('whole turns, the newest ones, in order, and always the input (13 #22)', () => {
  fc.assert(
    fc.property(cases, (c) => {
      const { messages, leftOutTurns, tooBig } = fit(c)
      const kept = new Set(turnIds(c.history).slice(leftOutTurns))
      const sent = c.history.filter((entry) => kept.has(entry.turnId))
      // Every text that is sent, in its order, cut nowhere.
      const expected: { role: string; text: string }[] = []
      for (const { role, text } of [...sent, { role: 'user', text: c.input }]) {
        const last = expected.at(-1)
        if (last?.role === role) last.text += `\n\n${text}`
        else expected.push({ role, text })
      }
      expect(messages).toEqual(
        expected.map(({ role, text }) => ({ role, parts: [{ kind: 'text', text }] })),
      )
      expect(messages[0]!.role).toBe('user')
      expect(messages.at(-1)!.role).toBe('user')

      const bytes = (texts: string[]) => texts.reduce((sum, t) => sum + Buffer.byteLength(t), 0)
      const estimate = estimateTokens(bytes([c.system, c.input, ...sent.map((e) => e.text)]))
      if (c.windowTokens !== null && sent.length > 0)
        expect(estimate).toBeLessThanOrEqual(c.windowTokens * 0.8)
      if (c.windowTokens !== null && estimateTokens(bytes([c.input])) > c.windowTokens)
        expect(tooBig).toBe(true)
      else if (c.drop === 'none') expect(tooBig).toBe(false)
    }),
    { numRuns: 300 },
  )
})

test('a larger window never leaves out more, and an unknown one leaves out nothing', () => {
  fc.assert(
    fc.property(cases, fc.integer({ min: 1, max: 300 }), fc.nat({ max: 300 }), (c, small, more) => {
      const left = (windowTokens: number | null) => fit({ ...c, windowTokens }).leftOutTurns
      expect(left(small + more)).toBeLessThanOrEqual(left(small))
      expect(left(null)).toBeLessThanOrEqual(left(small + more))
    }),
    { numRuns: 300 },
  )
  const history: Entry[] = [{ seq: 1, turnId: 'a', role: 'user', text: 'x'.repeat(1e6) }]
  const all = fit({ system: '', input: 'hi', history, windowTokens: null, drop: 'none' })
  expect(all).toMatchObject({ leftOutTurns: 0, tooBig: false })
})

test('a reply is asked for at a quarter of the window, from 256 to 8,192 tokens, and at 8,192 when it is not known', () => {
  fc.assert(
    fc.property(fc.integer({ min: 1, max: 2_000_000 }), (windowTokens) => {
      const limit = outputLimit(windowTokens)
      expect(Number.isInteger(limit)).toBe(true)
      expect(limit).toBeGreaterThanOrEqual(256)
      expect(limit).toBeLessThanOrEqual(8192)
      if (limit > 256) expect(limit * 4).toBeLessThanOrEqual(windowTokens)
      // Not less than it could be either.
      if (limit < 8192) expect((limit + 1) * 4).toBeGreaterThan(windowTokens)
    }),
    { numRuns: 500 },
  )
  expect([null, 1023, 1024, 1028, 32_767, 32_768].map(outputLimit)).toEqual([
    8192, 256, 256, 257, 8191, 8192,
  ])
})

test('80% is allowed and one token more is not; half is rounded up', () => {
  // 3 bytes are 1 token.
  const turn = (id: string): Entry => ({ seq: 0, turnId: id, role: 'user', text: 'x'.repeat(30) })
  const base = { system: 'x'.repeat(30), input: 'x'.repeat(30), drop: 'none' as const }
  const history = [turn('a'), turn('b'), turn('c')]
  expect(fit({ ...base, history, windowTokens: 63 }).leftOutTurns).toBe(0)
  expect(fit({ ...base, history, windowTokens: 62 }).leftOutTurns).toBe(1)
  const half = (turns: Entry[]) =>
    fit({ ...base, history: turns, windowTokens: null, drop: 'half' })
  expect(half(history)).toMatchObject({ leftOutTurns: 2, tooBig: false })
  expect(half([turn('a')])).toMatchObject({ leftOutTurns: 1, tooBig: false })
  expect(half([])).toMatchObject({ leftOutTurns: 0, tooBig: true })
})
