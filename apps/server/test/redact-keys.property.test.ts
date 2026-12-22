import fc from 'fast-check'
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, test } from 'vitest'
import { redactKeys } from '../src/redact-keys.ts'
import { redact, registerKnownSecret } from '../src/redact.ts'
import { anyKey, KEY_SHAPES, keyLines, pemMarker, shapedKey } from './helpers/made-up-keys.ts'

const root = fileURLToPath(new URL('../../../', import.meta.url))
// A failed assertion must not print a key either, so these compare to true or false.
const holds = (text: string, part: string) => text.includes(part)

describe('text without a key stays byte for byte (13 #31)', () => {
  test('random text, also with the prefixes and names around keys', () => {
    const piece = fc.oneof(
      fc.string({ maxLength: 60, unit: 'binary' }),
      fc.constantFrom('sk-', 'orc_attempts', 'scm_', 'AIza', 'xai-grok', 'AKIA', 'token = '),
      fc.constantFrom('const token = next()', 'password: hunter2', 'Bearer abc', '?key=v&x=1'),
      fc.constantFrom(pemMarker('BEGIN'), pemMarker('END'), '\n', ' '),
    )
    fc.assert(
      fc.property(fc.array(piece, { maxLength: 6 }), (parts) => {
        // A marker with a word right at the end of the text reads as a key that was cut: end with a sign.
        const text = `${parts.join(' ')}.`
        expect(redactKeys(text)).toBe(text)
      }),
      { numRuns: 500 },
    )
  })

  test("this repository's own sources", () => {
    const files = execFileSync(
      'git',
      [
        'ls-files',
        'apps/server/src',
        'apps/web/src',
        'packages/contract/src',
        'hermes-plugin/score_bridge',
        'scripts',
        'docs',
      ],
      { cwd: root, encoding: 'utf8', maxBuffer: 1 << 26 },
    )
      .split('\n')
      .filter((path) => /\.(?:ts|tsx|css|mjs|py|sh|md)$|scripts\/score$/.test(path))
      // Deleted and not committed yet: git still lists it.
      .filter((path) => existsSync(join(root, path)))
    expect(files.length).toBeGreaterThan(1000)
    const changed = files.filter((path) => {
      const text = readFileSync(join(root, path), 'utf8')
      return redactKeys(text) !== text
    })
    expect(changed).toEqual([])
  })

  test.each([
    'const token = next()',
    'SELECT * FROM orc_attempts WHERE orc_step_id = ?',
    'orc_attempts_by_state_and_step_and_room_and_job_index',
    'risk-assessment-for-the-q3-budget-review-and-planning-v2',
    'task-2026-12-22-notes-about-the-plan-and-what-comes-next',
    `if (text.startsWith('${pemMarker('BEGIN')}')) return authenticateWithCertificate(text)`,
    `the\n${pemMarker('END')}\nline closes it`,
  ])('%s', (text) => {
    expect(redactKeys(text)).toBe(text)
  })
})

test('an id after a word that ends in "sk" stays: a UUID, or hex digits only (NEW)', () => {
  const hex = (length: number) =>
    fc.string({
      unit: fc.constantFrom(...'0123456789abcdef'),
      minLength: length,
      maxLength: length,
    })
  fc.assert(
    fc.property(
      fc.constantFrom('task', 'disk', 'RISK', 'my-desk', 'a/mask'),
      fc.oneof(fc.uuid(), hex(32), hex(40), hex(64)),
      fc.boolean(),
      fc.constantFrom('', '.log', '/', ' done', '"'),
      (word, id, upper, after) => {
        const text = `${word}-${upper ? id.toUpperCase() : id}${after}`
        expect(redactKeys(text)).toBe(text)
        // With no letter before it, it is a key as before (words of letters only aside).
        if (/\d/.test(id)) expect(redactKeys(`"sk-${id}"`)).toBe('"[redacted]"')
      },
    ),
    { numRuns: 200 },
  )
})

describe('a key is gone wherever it is planted', () => {
  test.each(KEY_SHAPES)('%s: glued to any text, and before any cut', (_name, key) => {
    fc.assert(
      fc.property(
        fc.string({ maxLength: 20 }),
        key,
        fc.string({ maxLength: 20 }),
        fc.nat({ max: 200 }),
        (before, secret, after, cut) => {
          const safe = redactKeys(before + secret + after)
          // Eight characters after the prefix would already be a part of the key.
          const part = secret.slice(-12)
          expect(holds(safe, secret)).toBe(false)
          expect(holds(before + after, part) || !holds(safe.slice(0, cut), part)).toBe(true)
          expect(safe.startsWith(before.slice(0, -1))).toBe(true)
        },
      ),
      { numRuns: 60 },
    )
  })

  test('a private key in every form a tool shows it in, with or without its END', () => {
    const forms: ((lines: string[]) => string)[] = [
      (lines) => lines.join('\n'),
      (lines) => lines.join('\r\n'),
      (lines) => lines.join('\\n'),
      (lines) => lines.join(' '),
      (lines) => lines.map((line) => `    ${line}`).join('\n'),
      (lines) => lines.map((line, i) => `${i + 1}\t${line}`).join('\n'),
      (lines) => lines.map((line, i) => `${i + 1}→${line}`).join('\n'),
      (lines) => lines.map((line) => `+${line}`).join('\n'),
      (lines) => lines.map((line) => `-${line}`).join('\n'),
      (lines) => lines.map((line) => `"${line}\\n" +`).join('\n'),
    ]
    fc.assert(
      fc.property(
        keyLines,
        fc.constantFrom(...forms),
        fc.constantFrom('', 'RSA ', 'EC ', 'OPENSSH ', 'ENCRYPTED '),
        fc.boolean(),
        // How many times the text was put into JSON, one inside the other.
        fc.nat({ max: 3 }),
        (lines, form, kind, closed, wrapped) => {
          const all = [
            pemMarker('BEGIN', kind),
            ...lines,
            ...(closed ? [pemMarker('END', kind)] : []),
          ]
          let text = `before\n${form(all)}`
          for (let i = 0; i < wrapped; i++) text = JSON.stringify(text)
          const safe = redactKeys(text)
          expect(lines.some((line) => holds(safe, line.replace('==', '')))).toBe(false)
          expect(safe.startsWith(text.slice(0, text.indexOf('-----')).replace(/\W+$/, ''))).toBe(
            true,
          )
        },
      ),
      { numRuns: 600 },
    )
  })

  test('a key file inside JSON inside JSON is gone, and the rest of the JSON stays (NEW)', () => {
    fc.assert(
      fc.property(keyLines, fc.integer({ min: 1, max: 4 }), (lines, depth) => {
        const wrap = (key: string) => {
          let text = key
          for (let i = 0; i < depth; i++) text = JSON.stringify({ private_key: text, id: 'x' })
          return text
        }
        const pem = [pemMarker('BEGIN'), ...lines, pemMarker('END')].join('\n')
        expect(redactKeys(wrap(pem)) === wrap('[redacted]')).toBe(true)
      }),
      { numRuns: 100 },
    )
  })

  test('what follows a private key stays, and the tail of a key file is known by its END', () => {
    fc.assert(
      fc.property(keyLines, (lines) => {
        const body = lines.join('\n')
        const whole = `a\n${pemMarker('BEGIN')}\n${body}\n${pemMarker('END')}\nbuild ok`
        expect(redactKeys(whole) === 'a\n[redacted]\nbuild ok').toBe(true)
        const open = `a\n${pemMarker('BEGIN')}\n${lines[0]}\nbuild ok, no errors`
        expect(redactKeys(open) === 'a\n[redacted]\nbuild ok, no errors').toBe(true)
        const tail = `${body.slice(7)}\n${pemMarker('END')}\nbuild ok`
        expect(redactKeys(tail) === '[redacted]\nbuild ok').toBe(true)
      }),
      { numRuns: 60 },
    )
  })

  test('the headers of an old private key don’t hide its lines', () => {
    const [line] = fc.sample(keyLines, 1)[0]!
    const text = `${pemMarker('BEGIN', 'RSA ')}\nProc-Type: 4,ENCRYPTED\nDEK-Info: AES-128-CBC,00\n\n${line}`
    expect(redactKeys(text) === '[redacted]').toBe(true)
  })

  test('a long text of near misses takes no long time', () => {
    const near = [
      `${pemMarker('BEGIN')}\n`.repeat(4000),
      `a\n${pemMarker('END')}\n`.repeat(4000),
      `${pemMarker('BEGIN')}${'1:'.repeat(100_000)}`,
      `sk-${'a-'.repeat(100_000)}`,
      `${'A'.repeat(63)}\n`.repeat(4000),
      `${pemMarker('BEGIN')}${'\\'.repeat(200_000)}`,
      `${pemMarker('BEGIN')}\\\\`.repeat(4000),
    ]
    const started = performance.now()
    for (const text of near) redactKeys(text)
    expect(performance.now() - started).toBeLessThan(5000)
  })
})

describe('registered secrets', () => {
  test('redactKeys removes every registered secret that redact removes (R2-2b)', () => {
    fc.assert(
      fc.property(
        fc.array(anyKey, { minLength: 1, maxLength: 4 }),
        fc.string({ maxLength: 20 }),
        (keys, around) => {
          keys.forEach(registerKnownSecret)
          const text = keys.map((key) => around + key + around).join('\n')
          for (const clean of [redactKeys, redact])
            expect(keys.some((key) => holds(clean(text), key))).toBe(false)
        },
      ),
      { numRuns: 100 },
    )
  })

  test('a secret inside or overlapping another leaves no rest of it, in both (bug 71)', () => {
    fc.assert(
      fc.property(
        shapedKey.filter((key) => key.length >= 40),
        fc.integer({ min: 16, max: 24 }),
        fc.boolean(),
        (key, cut, reversed) => {
          // Letters only in between, so that no shape helps: this is about the registered ones.
          const long = `zz${key.replace(/[^A-Za-z]/g, 'y')}`
          const parts = [long.slice(0, cut), long.slice(cut - 8, cut + 12), long]
          for (const part of reversed ? parts.toReversed() : parts) registerKnownSecret(part)
          expect(redactKeys(`a ${long} b`) === 'a [redacted] b').toBe(true)
          expect(redact(`a ${long} b`) === 'a [redacted] b').toBe(true)
        },
      ),
      { numRuns: 60 },
    )
  })
})

test('redact knows Google and xAI keys, glued ones too, and still judges the value after a name with one', () => {
  const shapes = KEY_SHAPES.filter(([name]) => name === 'Google' || name === 'xAI')
  expect(shapes).toHaveLength(2)
  for (const [, key] of shapes)
    fc.assert(
      fc.property(
        fc.string({ maxLength: 12 }),
        key,
        fc.string({ maxLength: 12 }),
        (a, secret, b) => {
          expect(holds(redact(a + secret + b), secret)).toBe(false)
          const named = redact(`API_KEY_${secret}=super-secret-value`)
          expect(holds(named, secret) || holds(named, 'super-secret-value')).toBe(false)
          expect(redact(named) === named).toBe(true)
        },
      ),
      { numRuns: 100 },
    )
})
