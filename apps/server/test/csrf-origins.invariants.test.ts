import fc from 'fast-check'
import { expect, test } from 'vitest'
import { allowedOriginsFor } from '../src/auth/csrf.ts'
import { loadConfig } from '../src/config.ts'

const loopback = ['127.0.0.1', 'localhost', '[::1]']

// PROPERTY-TESTED: for any port and scheme.
test('a loopback web origin allows all three loopback spellings and the server origin; nothing else', () => {
  fc.assert(
    fc.property(
      fc.constantFrom(...loopback),
      fc.integer({ min: 1024, max: 65535 }),
      fc.constantFrom('http', 'https'),
      (host, port, scheme) => {
        const config = loadConfig({ SCORE_WEB_ORIGIN: `${scheme}://${host}:${port}` })
        const allowed = allowedOriginsFor(config)
        for (const alias of loopback) expect(allowed.has(`${scheme}://${alias}:${port}`)).toBe(true)
        expect(allowed.has(`${scheme}://evil.example:${port}`)).toBe(false)
        expect(allowed.has('null')).toBe(false)
      },
    ),
    { numRuns: 60 },
  )
})

test('a non-loopback web origin is allowed exactly, with no loopback alias', () => {
  const allowed = allowedOriginsFor(loadConfig({ SCORE_WEB_ORIGIN: 'https://web.example:5173' }))
  expect(allowed.has('https://web.example:5173')).toBe(true)
  expect(allowed.has('https://web.example:5174')).toBe(false)
  expect(allowed.has('http://web.example:5173')).toBe(false)
})
