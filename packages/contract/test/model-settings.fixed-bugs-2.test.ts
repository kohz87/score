import fc from 'fast-check'
import { expect, test } from 'vitest'
import { ModelSettingsUpdateSchema, STT_PROVIDERS } from '../src/index.ts'

// audit5-e 49c177f5: fallback chains have any length, and speech-to-text can go back to Automatic (provider null).

const name = fc.stringMatching(/^[A-Za-z0-9][A-Za-z0-9._:/@+#-]{0,30}$/)
const ref = fc.record({ provider: name, model: name })

test('an update carries a fallback chain of any length', () => {
  fc.assert(
    fc.property(fc.array(ref, { minLength: 11, maxLength: 60 }), (fallbacks) => {
      expect(ModelSettingsUpdateSchema.safeParse({ fallbacks }).success).toBe(true)
    }),
    { numRuns: 40 },
  )
})

test('a leading dash or a NUL in a chain entry is still refused (names travel as CLI arguments)', () => {
  fc.assert(
    fc.property(name, fc.constantFrom('-x', '\0a', ' a'), (ok, bad) => {
      expect(
        ModelSettingsUpdateSchema.safeParse({ fallbacks: [{ provider: ok, model: bad }] }).success,
      ).toBe(false)
    }),
    { numRuns: 30 },
  )
})

test('speech-to-text provider may be null (Automatic) or any listed provider, nothing else', () => {
  const ids: string[] = STT_PROVIDERS.map((item) => item.id)
  for (const provider of [null, ...ids])
    expect(
      ModelSettingsUpdateSchema.safeParse({ speech: { stt: { provider } } } as unknown).success,
    ).toBe(true)
  fc.assert(
    fc.property(
      fc.string({ maxLength: 12 }).filter((s) => !ids.includes(s)),
      (provider) => {
        expect(
          ModelSettingsUpdateSchema.safeParse({ speech: { stt: { provider } } } as unknown).success,
        ).toBe(false)
      },
    ),
    { numRuns: 30 },
  )
})
