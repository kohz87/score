import fc from 'fast-check'
import { expect, test } from 'vitest'
import { hasKeyBody, redact } from '../src/redact.ts'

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

test('names under names: the key at the end is taken out', () => {
  const nested = [
    `env:\n  secrets:\n    db_password: ${KEY}`,
    `data:\n  credentials:\n    password: ${KEY}`,
    `secrets: password = ${KEY}`,
    `{"env": {"secrets": {"password": "${KEY}"}}}`,
    `{"env":{"secrets":{"password":"${KEY}"}}}`,
    `secrets:\n  port: 80\n  password: ${KEY}`,
    `{"cmd":"password: \\"${KEY} y\\""}`,
  ]
  for (const text of nested) expect(redact(text), text).not.toContain(KEY)
  expect(redact(nested.at(-1)!)).toBe('{"cmd":"password: [redacted]"}')
})

/** The rule as it was before (up to 24 December 2026): the value after any name was used up. */
const OLD = /(?<![\w-])(["']?([\w-]+(?: +[\w-]+){0,3})["']?\s*[=:]\s*)(?!\[redacted\])("[^"\r\n]*"|'[^'\r\n]*'|[^\s&,;}\]]+)/gi // prettier-ignore
const KEYS = /password|passwd|secret|token|apikey|authorization|cookie|credential/
const before24 = (text: string) =>
  text.replace(OLD, (match: string, prefix: string, key: string) =>
    KEYS.test(key.toLowerCase().replace(/[_\- ]/g, '')) ? `${prefix}[redacted]` : match,
  )

test('nothing that was hidden before is readable now, whatever stands around it', () => {
  const secret = fc.integer({ min: 100, max: 999 }).map((n) => `Zq${n}x`)
  const word = fc.constantFrom('env', 'secrets', 'password', 'my token', 'API_KEY', 'port', 'note', 'credentials') // prettier-ignore
  const mark = fc.constantFrom(':', '=', ' = ', ': ', ':\n  ', '"', "'", '\\"', '{', '}', '{"', '": "', '": {"', '": ', ', ', ' ', '\n', '[', ']', '/') // prettier-ignore
  fc.assert(
    fc.property(fc.array(fc.oneof(word, mark, mark, secret), { maxLength: 24 }), (parts) => {
      const text = parts.join('')
      const [then, now] = [before24(text), redact(text)]
      for (const one of parts.filter((part) => /^Zq\d+x$/.test(part)))
        if (!then.includes(one)) expect(now.includes(one), JSON.stringify(text)).toBe(false)
    }),
    { numRuns: Number(process.env['LONG'] ?? 20_000) },
  )
  expect(hasKeyBody(KEY)).toBe(false)
})

test('the cost grows with the length, not with its square', () => {
  for (const piece of [
    'ab:cd:',
    'a:',
    'token:',
    'token="',
    "secrets: '",
    'password:\n',
    'a b c d ',
    '{"token":',
    '\\"token=\\"',
    ' ',
    '\n',
  ]) {
    // prettier-ignore
    const text = piece.repeat(Math.ceil(400_000 / piece.length))
    const from = performance.now()
    redact(`token${text}`)
    expect(performance.now() - from, piece).toBeLessThan(2000)
  }
})
