import fc from 'fast-check'
import { expect, test } from 'vitest'
import {
  deriveSettings,
  planWrites,
  type RawSettings,
} from '../../../src/hermes/live/model-settings.ts'

// Fixed bug (3.9.0 review, 31cd1f77): a custom Hermes effort showed as Default (so it could not be unset), and Default
// did nothing when the held value was not a string.

const raw = (effort: unknown): RawSettings => ({
  fallback_providers: [],
  fallback_model: null,
  model_aliases: {},
  tts: {},
  stt: {},
  agent: { reasoning_effort: effort },
})

test('whatever non-empty value Hermes holds is shown, never read as Default', () => {
  fc.assert(
    fc.property(
      fc.oneof(
        fc.stringMatching(/^[a-z]{1,10}$/),
        fc.integer(),
        fc.record({ level: fc.integer() }),
      ),
      (value) => {
        const shown = deriveSettings(raw(value)).effort
        expect(shown).not.toBeNull()
        if (typeof value === 'string') expect(shown).toBe(value)
      },
    ),
    { numRuns: 60 },
  )
})

test('unset, null and blank read as Default', () => {
  for (const value of [undefined, null, '', '   '])
    expect(deriveSettings(raw(value)).effort).toBeNull()
})

test('Default unsets any held value, however odd, and writes nothing when nothing is held', () => {
  fc.assert(
    fc.property(
      fc.oneof(fc.integer(), fc.stringMatching(/^[a-z]{1,10}$/), fc.constant({ a: 1 })),
      (held) => {
        expect(planWrites(raw(held), { effort: null })).toEqual([
          { kind: 'unset', key: 'agent.reasoning_effort' },
        ])
      },
    ),
    { numRuns: 40 },
  )
  for (const held of [undefined, null, ''])
    expect(planWrites(raw(held), { effort: null })).toEqual([])
})
