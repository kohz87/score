import fc from 'fast-check'
import { expect, test } from 'vitest'
import { createCodexParser } from '../../src/runtimes/coding/codex.ts'
import { isRetryNotice } from '../../src/runtimes/coding/codex-helpers.ts'
import { parseReceipt } from '../../src/runtimes/coding/supervisor.mjs'
import { agentMessage, codexLine, turnCompleted } from './coding-drivers-helpers.ts'

// 7.7a re-review 5 #1 (cd7b3166, FU #2): only the anchored `Reconnecting... n/m` (1 <= n <= m) notice is harmless.
test('a retry notice is exactly the anchored form with 1 <= n <= m; text that only mentions one is not', () => {
  fc.assert(
    fc.property(
      fc.nat({ max: 20 }),
      fc.nat({ max: 20 }),
      fc.string({ maxLength: 30 }).filter((s) => !/^\d/.test(s)),
      fc.stringMatching(/^[A-Za-z0-9 :.]{1,12}$/),
      (n, m, reason, prefix) => {
        expect(isRetryNotice(`Reconnecting... ${n}/${m}${reason}`)).toBe(n >= 1 && n <= m)
        // Anything in front of the anchor makes it a different message.
        expect(isRetryNotice(`${prefix}Reconnecting... 1/5`)).toBe(false)
      },
    ),
    { numRuns: 60 },
  )
})

// 7.7a re-review 6 #1 (daa79ac1, FT #1): one terminal per attempt; a failed terminal is never replaced.
const afterwards = fc.array(
  fc.constantFrom(
    agentMessage('m1', 'All done.'),
    turnCompleted,
    codexLine({ type: 'turn.failed', error: { message: 'again' } }),
  ),
  { maxLength: 4 },
)

test('whatever follows a failed Codex terminal, the failure stays the only result and the attempt is loss', () => {
  fc.assert(
    fc.property(afterwards, (rest) => {
      const parser = createCodexParser()
      const events = [codexLine({ type: 'turn.failed', error: { message: 'x' } }), ...rest].flatMap(
        (line) => parser.parse(line),
      )
      const results = events.filter((event) => event.kind === 'result')
      expect(results).toHaveLength(1)
      expect(results[0]).toMatchObject({ verdict: { eligible: false } })
      if (rest.some((line) => line === turnCompleted)) expect(parser.lossReason?.()).toBeTruthy()
    }),
    { numRuns: 40 },
  )
})

test('a second terminal after a completed Codex turn is loss', () => {
  fc.assert(
    fc.property(
      fc.constantFrom(turnCompleted, codexLine({ type: 'turn.failed', error: { message: 'x' } })),
      (second) => {
        const parser = createCodexParser()
        const events = [agentMessage('m1', 'Done.'), turnCompleted, second].flatMap((line) =>
          parser.parse(line),
        )
        expect(events.filter((event) => event.kind === 'result')).toHaveLength(1)
        expect(parser.lossReason?.()).toBeTruthy()
      },
    ),
    { numRuns: 10 },
  )
})

// 7.7a FX1 #8 / FX4 reader (e0d46651, 0830978d): a receipt is proof only when it is whole and about this launch.
test('a receipt missing a required field, or about another launch or generation, is never present', () => {
  const ended = { launch: 'L', generation: 2, at: 5, code: 0, signal: null, survivorsKilled: false }
  const required = Object.keys(ended).filter((key) => key !== 'signal') as (keyof typeof ended)[]
  expect(parseReceipt(JSON.stringify(ended), 'ended', { launch: 'L', generation: 2 }).state).toBe(
    'present',
  )
  fc.assert(
    fc.property(
      fc.constantFrom(...required),
      fc.string({ minLength: 1, maxLength: 8 }).filter((s) => s !== 'L'),
      fc.integer({ min: 3, max: 50 }),
      (field, otherLaunch, otherGeneration) => {
        const { [field]: _dropped, ...partial } = ended
        void _dropped
        expect(parseReceipt(JSON.stringify(partial), 'ended', { launch: 'L' }).state).toBe(
          'invalid',
        )
        const text = JSON.stringify(ended)
        expect(parseReceipt(text, 'ended', { launch: otherLaunch }).state).toBe('invalid')
        expect(parseReceipt(text, 'ended', { generation: otherGeneration }).state).toBe('invalid')
      },
    ),
    { numRuns: 40 },
  )
})
