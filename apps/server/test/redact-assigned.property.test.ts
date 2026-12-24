import fc from 'fast-check'
import { expect, test } from 'vitest'
import { redact } from '../src/redact.ts'

// NEW U5-2v: whatever name and colon stand before it, on the same line or above, the value of a key's name is taken out.

const KEY = 'Zq7Rt2Lm9'
const before = fc.constantFrom('Use this:', 'Settings:', 'note =', 'env:', 'a: b:', 'My new key goes here:', '- step 1:') // prettier-ignore
const gap = fc.constantFrom('\n', ' ', '\n\n', '\r\n', '\n  ', '')
const name = fc.constantFrom('API_KEY', 'password', 'export SECRET', 'client_secret', 'X-Token')
const sign = fc.constantFrom('=', ': ', ' = ')
const quote = fc.constantFrom('', '"', "'")

test('a key under a line that ends with a colon is taken out, and what stands before it stays', () => {
  fc.assert(
    fc.property(fc.array(fc.tuple(before, gap), { minLength: 1, maxLength: 4 }), name, sign, quote, (lines, key, is, q) => {
      const head = lines.map((line) => line.join('')).join('')
      const clean = redact(`${head}${key}${is}${q}${KEY}${q}\nNext line`)
      expect(clean).not.toContain(KEY)
      expect(clean).toContain('Next line')
      expect(clean.startsWith(lines[0]![0].slice(0, 3))).toBe(true)
    }), // prettier-ignore
    { numRuns: 500 },
  )
})

test('inside a quoted value it is taken out as well, and the quotes stay', () => {
  expect(redact(`{"cmd": "API_KEY=${KEY}"}`)).toBe('{"cmd": "API_KEY=[redacted]"}')
  expect(redact('{"cmd": "ls -la", "at": "12:30"}')).toBe('{"cmd": "ls -la", "at": "12:30"}')
})
