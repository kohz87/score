import fc from 'fast-check'
import { describe, expect, test } from 'vitest'
import { redact, redactBounded, redactValue } from '../src/redact.ts'

const alnum = fc.stringMatching(/^[A-Za-z0-9]{1,40}$/)
const b64 = (min: number) => fc.stringMatching(new RegExp(`^[A-Za-z0-9_-]{${min},48}$`))
const text = fc.string({ maxLength: 120 })

describe('redact', () => {
  test('is idempotent on arbitrary text', () => {
    fc.assert(
      fc.property(text, (s) => redact(redact(s)) === redact(s)),
      { numRuns: 500 },
    )
  })

  test('is idempotent on text built from credential-shaped fragments', () => {
    const fragment = fc.oneof(
      text,
      b64(8).map((t) => `sk-${t}`),
      b64(8).map((t) => `scm_${t}`),
      b64(8).map((t) => `Bearer ${t}`),
      b64(16).map((t) => `password=${t}`),
      b64(16).map((t) => `"token": "${t}"`),
      b64(16).map((t) => `https://u:${t}@host/x`),
      b64(16).map((t) => `/pair#${t}`),
      b64(8).map((t) => `?api_key=${t}&x=1`),
    )
    fc.assert(
      fc.property(fc.array(fragment, { maxLength: 5 }), (parts) => {
        const s = parts.join(' ')
        expect(redact(redact(s))).toBe(redact(s))
      }),
      { numRuns: 500 },
    )
  })

  test('removes every distinctive token shape wherever it sits', () => {
    const shapes: [string, fc.Arbitrary<string>][] = [
      ['sk-', b64(8)],
      ['scm_', b64(8)],
      ['orc_', b64(8)],
      ['xtc_', b64(8)],
      ['ghp_', fc.stringMatching(/^[A-Za-z0-9_]{8,40}$/)],
    ]
    for (const [prefix, body] of shapes) {
      fc.assert(
        fc.property(
          fc.stringMatching(/^[a-z ]{0,10}$/),
          body,
          fc.stringMatching(/^[ .]{0,3}$/),
          (a, b, c) => {
            const out = redact(`${a} ${prefix}${b}${c}`)
            expect(out).not.toContain(`${prefix}${b}`)
          },
        ),
        { numRuns: 100 },
      )
    }
  })

  test('removes the value of a credential assignment', () => {
    fc.assert(
      fc.property(
        fc.constantFrom('password', 'secret', 'token', 'api_key', 'Authorization'),
        alnum.filter((v) => v !== 'redacted'),
        (name, value) => {
          expect(redact(`${name}=${value}`)).toBe(`${name}=[redacted]`)
        },
      ),
      { numRuns: 200 },
    )
  })

  test('never changes a safe string (words and spaces only)', () => {
    fc.assert(
      fc.property(fc.stringMatching(/^[a-z ]{0,60}$/), (s) => redact(s) === s),
      { numRuns: 300 },
    )
  })

  test('only shrinks a string by a bounded replacement: length never grows more than 10 per match', () => {
    fc.assert(
      fc.property(text, (s) => {
        // "[redacted]" is 10 characters; a replacement removes at least one. So output <= 10 * input length.
        expect(redact(s).length).toBeLessThanOrEqual(10 * Math.max(s.length, 1))
      }),
      { numRuns: 300 },
    )
  })
})

describe('redactBounded', () => {
  test('stays within the byte budget and is a prefix of the redacted text', () => {
    fc.assert(
      fc.property(
        fc.string({ maxLength: 80, unit: 'binary' }),
        fc.integer({ min: 0, max: 100 }),
        (s, bytes) => {
          const out = redactBounded(s, bytes)
          expect(Buffer.byteLength(out)).toBeLessThanOrEqual(bytes)
          expect(redact(s).startsWith(out)).toBe(true)
        },
      ),
      { numRuns: 300 },
    )
  })

  test('cutting happens after redaction: a secret never leaves as a prefix', () => {
    fc.assert(
      fc.property(b64(16), fc.integer({ min: 0, max: 40 }), (body, bytes) => {
        const out = redactBounded(`here sk-${body}`, bytes)
        expect(out).not.toContain('sk-')
      }),
      { numRuns: 200 },
    )
  })
})

describe('redactValue', () => {
  const json = fc.jsonValue()
  test('is idempotent on arbitrary JSON', () => {
    fc.assert(
      fc.property(
        json,
        (v) => JSON.stringify(redactValue(redactValue(v))) === JSON.stringify(redactValue(v)),
      ),
      {
        numRuns: 300,
      },
    )
  })

  test('keeps numbers and booleans under credential-named keys (input_tokens survives)', () => {
    expect(redactValue({ input_tokens: 12, token: true, secret: null })).toEqual({
      input_tokens: 12,
      token: true,
      secret: null,
    })
  })

  test('replaces every string under a credential-named key', () => {
    fc.assert(
      fc.property(
        fc.constantFrom('password', 'apiKey', 'x-api-key', 'Cookie'),
        fc.string({ minLength: 1 }),
        (key, v) => {
          const out = redactValue({ [key]: v }) as Record<string, unknown>
          expect(Object.values(out)).toEqual(['[redacted]'])
        },
      ),
      { numRuns: 100 },
    )
  })
})

// COUNTEREXAMPLE, FIXED: the AWS key-id pattern was bounded by `\b` on both sides, so a key id glued to a word
// character (`ASIAIOSFODNN7EXAMPLE_x`, `xASIAIOSFODNN7EXAMPLE`) passed through. The pattern now has no boundaries, and
// the same for `ghp_` tokens; the plugin's redact.py matches (test_invariants_redact_glued.py).
describe('an AWS key id or GitHub token glued to other text is still redacted', () => {
  test('examples', () => {
    expect(redact('ASIAIOSFODNN7EXAMPLE')).toBe('[redacted]')
    expect(redact('ASIAIOSFODNN7EXAMPLE_x')).toBe('[redacted]_x')
    expect(redact('xASIAIOSFODNN7EXAMPLE')).toBe('x[redacted]')
    expect(redact('ghp_abcdefgh12345678é')).toBe('[redacted]é')
  })
  test('a key id inside a credential name never stops the value being redacted (EG review)', () => {
    const out = redact('API_KEY_ASIAIOSFODNN7EXAMPLE=super-secret-value')
    expect(out).not.toContain('super-secret-value')
    expect(out).not.toContain('ASIAIOSFODNN7EXAMPLE')
    expect(redact(out)).toBe(out)
  })
  test('wherever it sits (property)', () => {
    const upper = fc.constantFrom(...'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789')
    const id = fc
      .tuple(fc.constantFrom('AKIA', 'ASIA'), fc.array(upper, { minLength: 16, maxLength: 16 }))
      .map(([prefix, body]) => prefix + body.join(''))
    fc.assert(
      fc.property(
        fc.string({ maxLength: 12 }),
        id,
        fc.string({ maxLength: 12 }),
        (before, key, after) => {
          expect(redact(before + key + after)).not.toContain(key)
        },
      ),
      { numRuns: 200 },
    )
  })
})

describe('a full-length key glued to text before it (owner, 2026-12-08)', () => {
  const body = 'a1B2'.repeat(10)
  test.each([
    ['x' + 'sk-' + body],
    ['x_' + 'sk-' + 'proj-' + body],
    ['my_' + 'ghp_' + 'Ab3'.repeat(12)],
    ['see' + 'github_pat_' + 'Ab3_'.repeat(16)],
  ])('%s is redacted', (text) => {
    const out = redact(text)
    expect(out).toContain('[redacted]')
    expect(out).not.toMatch(/a1B2a1B2|Ab3Ab3/)
    expect(redact(out)).toBe(out)
  })
  test.each([
    ['task-12345678'],
    ['risk-assessment-for-the-q3-budget-review-and-planning'],
    ['the desk-booking-system-implementation-plan-v2 is ready'],
  ])('%s is left alone', (text) => {
    expect(redact(text)).toBe(text)
  })
})
