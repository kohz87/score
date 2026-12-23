import fc from 'fast-check'
import { beforeAll, expect, test } from 'vitest'
import { keySafeCut, redactKeys } from '../../src/redact-keys.ts'
import { registerKnownSecret } from '../../src/redact.ts'
import { createPieces, plainOutput } from '../../src/runtimes/score/sandbox/clean-pieces.ts'
import { madeUpKey } from './files-helpers.ts'

// RT.U4-1b: output that is shown while a command runs. A key can lie across any two pieces.

const HELD = 'made-up-held-key-Zq7Xw3Rt9Lm2'
const LINES = 'made-up two\nlined-secret-8842\nend'
const BODY = ['Ab1/', 'Cd2+', 'Ef3x'].map((part) => part.repeat(16)).concat('Gh4yIj5zKl6wMn7v')
const PEM = `-----BEGIN RSA PRIVATE KEY-----\n${BODY.join('\n')}\n-----END RSA PRIVATE KEY-----`
const KEYS = {
  token: madeUpKey('Zz9'),
  held: HELD,
  'over two lines': LINES,
  pem: PEM,
  'pem with CRLF': PEM.replaceAll('\n', '\r\n'),
  'pem in JSON': JSON.stringify(PEM),
  'pem with line numbers': PEM.replace(/^/gm, '  12\t'),
  'pem without BEGIN': PEM.slice(PEM.indexOf('\n') + 1),
}
beforeAll(() => {
  registerKnownSecret(HELD)
  registerKnownSecret(LINES)
})
/** Every 12 characters of a key that aren't in a marker, a word any text may have. */
const bitsOf = (key: string): string[] =>
  key
    .split(/-----[A-Z ]+-----|\\n|[\r\n\t"]/)
    .flatMap((part) =>
      Array.from({ length: Math.max(0, part.length - 11) }, (_, at) => part.slice(at, at + 12)),
    )
const BITS = Object.values(KEYS).flatMap(bitsOf)
/** A part of a key that is in `text`, and that `redactKeys` finds in `whole` when it gets it at once. */
const leaked = (text: string, whole = '') => {
  const known = redactKeys(plainOutput(whole))
  return BITS.find((bit) => text.includes(bit) && !known.includes(bit))
}
/** Parts one after another, mostly on lines of their own. */
const joined = (part: fc.Arbitrary<string>, maxLength: number) =>
  fc
    .array(fc.tuple(part, fc.constantFrom('\n', '\n', '\n', ' ', '"')), { maxLength })
    .map((parts) => parts.flat().join(''))

const CODES = ['\u001b[31m', '\u001b[0m', '\u001b]52;c;QQ==\u0007', '\u0000', '\u202e', '\u009b1m']
const coloured = fc
  .tuple(fc.constantFrom(...Object.values(KEYS)), fc.nat(), fc.option(fc.constantFrom(...CODES)))
  .map(([key, at, code]) => {
    const place = at % key.length
    return code === null ? key : key.slice(0, place) + code + key.slice(place)
  })
const plain = fc.constantFrom(
  ...[
    'ok 12 tests\n',
    'é漢🙂 ',
    '\r',
    '\r\n',
    '\n',
    ' 40%\r',
    'src/feed.ts: 3\n',
    '\t{ "a": 1 }\n',
  ],
  ...[
    '-----BEGIN PRIVATE KEY----- is a marker\n',
    '-----END PRIVATE KEY-----\n',
    '\u001b[1mbold\u001b[0m ',
  ],
  `${'a1b2'.repeat(10)}\n`,
)
/** Cuts the bytes at these places, also in the middle of a character. */
const chunksOf = (bytes: Buffer, places: readonly number[]): Buffer[] => {
  const at = [...new Set(places.map((place) => place % (bytes.length + 1)))].sort((a, b) => a - b)
  return [0, ...at].map((from, n) => bytes.subarray(from, at[n]))
}
const places = fc.array(fc.nat({ max: 3000 }), { maxLength: 25 })

function inPieces(chunks: readonly Buffer[], cut: boolean, flushes: readonly boolean[]) {
  const pieces: string[] = []
  const cleaner = createPieces((text) => void pieces.push(text))
  chunks.forEach((chunk, n) => {
    cleaner.take('out', chunk)
    if (flushes[n % flushes.length]) cleaner.flush()
  })
  cleaner.end(cut)
  return pieces
}

test('no key and no part of one leaves in the pieces, wherever they and the output are cut (U4-1j)', () => {
  const seen = { onTheWay: 0, cut: 0, clean: 0 }
  fc.assert(
    fc.property(
      joined(fc.oneof(plain, coloured), 12),
      places,
      fc.option(fc.nat({ max: 3000 })),
      fc.array(fc.boolean(), { minLength: 1, maxLength: 6 }),
      (text, at, stopped, flushes) => {
        const all = Buffer.from(text)
        const cut = stopped !== null && stopped < all.length
        const pieces = inPieces(chunksOf(cut ? all.subarray(0, stopped) : all, at), cut, flushes)
        expect(leaked(pieces.join(''), text)).toBeUndefined()
        seen.clean += Number(leaked(redactKeys(plainOutput(text))) === undefined)
        for (const piece of pieces.slice(0, -1)) expect(piece.endsWith('\n')).toBe(true)
        seen.onTheWay += Number(pieces.length > 1)
        seen.cut += Number(cut)
      },
    ),
    { numRuns: 1500 },
  )
  expect(Math.min(...Object.values(seen))).toBeGreaterThan(200)
})

test('without a key every piece together is the whole text, without its control codes', () => {
  const text = fc.array(fc.oneof(plain, fc.string({ unit: 'binary', maxLength: 20 })), {
    maxLength: 20,
  })
  fc.assert(
    fc.property(text, places, fc.array(fc.boolean(), { minLength: 1 }), (parts, at, flushes) => {
      const all = parts.join('').toWellFormed()
      fc.pre(redactKeys(plainOutput(all)) === plainOutput(all))
      const said = inPieces(chunksOf(Buffer.from(all), at), false, flushes).join('')
      expect(said).toBe(plainOutput(all))
      expect(said).not.toMatch(/[^\P{Cc}\n\t]|[\u202a-\u202e\u2066-\u2069]/u)
    }),
    { numRuns: 500 },
  )
})

test('a text cut where keySafeCut says loses the same keys in two parts as in one', () => {
  fc.assert(
    fc.property(
      joined(fc.oneof(plain, fc.constantFrom(...Object.values(KEYS))), 10),
      fc.nat({ max: 3000 }),
      (text, place) => {
        const all = plainOutput(text)
        const lines = all.slice(0, all.lastIndexOf('\n', place % (all.length + 1)) + 1)
        const cut = keySafeCut(lines)
        expect(cut === lines.length || cut === 0 || lines[cut - 1] === '\n').toBe(true)
        const both = redactKeys(all.slice(0, cut)) + redactKeys(all.slice(cut))
        expect(leaked(both, all)).toBeUndefined()
      },
    ),
    { numRuns: 1000 },
  )
})

test('ordinary lines go on at once; what may be a key waits, and goes on when it is none', () => {
  const pieces: string[] = []
  const cleaner = createPieces((text) => void pieces.push(text))
  const print = (text: string, stream: 'out' | 'err' = 'out') => {
    cleaner.take(stream, Buffer.from(text))
    cleaner.flush()
    return pieces.splice(0).join('')
  }
  expect(print('one\ntw')).toBe('one\n')
  expect(print('o\r')).toBe('')
  expect(print('three\r\n')).toBe('two\nthree\n')
  expect(print(`${BODY[0]}\n`)).toBe('')
  expect(print('no key after all\n')).toBe(`${BODY[0]}\nno key after all\n`)
  expect(print('-----BEGIN PRIVATE KEY-----\n')).toBe('')
  expect(print(`${BODY[0]}\n`)).toBe('')
  expect(print('-----END PRIVATE KEY-----\nafter\n')).toBe('[redacted]\nafter\n')
  // Two halves in the two streams never stand side by side.
  expect(print(HELD.slice(0, 15))).toBe('')
  expect(print(HELD.slice(15), 'err')).toBe('')
  cleaner.end(false)
  expect(pieces.join('')).toBe(`${HELD.slice(0, 15)}\n${HELD.slice(15)}`)
})

test('output that stops in a long private key without its first line shows none of the key', () => {
  const lines = Array.from({ length: 30 }, (_, n) => `${BODY[n % 3]}\n`)
  const all = Buffer.from(`before it:\n${lines.join('')}`)
  for (const flush of [true, false])
    expect(inPieces([all], true, [flush]).join('')).toBe('before it:\n')
})

test('a megabyte of the worst text is searched fast enough to do it four times a second', () => {
  const worst = {
    'no line break': 'a'.repeat(1e6),
    'only markers': '-----BEGIN PRIVATE KEY-----\n'.repeat(35_000),
    'only ends': '-----END PRIVATE KEY-----\n'.repeat(38_000),
    'only key lines': `${BODY[0]}\n`.repeat(15_000),
    'open codes': '\u001b]'.repeat(500_000),
    'empty lines': '\n'.repeat(1e6),
  }
  for (const [name, text] of Object.entries(worst)) {
    const cleaner = createPieces(() => undefined)
    cleaner.take('out', Buffer.from(text))
    const began = performance.now()
    cleaner.flush()
    cleaner.end(true)
    expect(performance.now() - began, name).toBeLessThan(2000)
    console.info(`${name}: ${Math.round(performance.now() - began)} ms`)
  }
})
