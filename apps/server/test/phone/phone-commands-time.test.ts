import fc from 'fast-check'
import { afterAll, expect, test } from 'vitest'
import { commandOnPhone } from '../../src/app-phone-commands.ts'
import { isReadable } from '../../src/domain/engine/command-check/names.ts'
import { setsInFormula } from '../../src/telegram/plain-command.ts'
import { base, leave, may } from './command-cards.ts'

// Decision 274: whoever writes a command may want its card to take long. The list of what waits is read on Score's only thread.

afterAll(leave)

const SIZE = 4_000
/** As in command-check-time.test.ts: GitHub's processors are shared and slower. */
const LIMIT_MS = process.env['CI'] ? 150 : 50
const fill = (piece: string) => piece.repeat(Math.ceil(SIZE / piece.length)).slice(0, SIZE)

/** The processor time of this thread. The least of up to five runs: a cold cache or a shared core only makes one dearer. */
function workOf(run: () => unknown): number {
  let least = Infinity
  for (let runs = 0; runs < 5 && least >= LIMIT_MS; runs += 1) {
    const from = process.threadCpuUsage()
    run()
    const { user, system } = process.threadCpuUsage(from)
    least = Math.min(least, (user + system) / 1000)
  }
  return least
}
const judge = (command: string) => commandOnPhone({ ...base, command })

const PIECES = [
  ...`a s 0 / . - * ? = : ; & | > < ( ) { } ' " \` $ \\ # , [ ] @ ! _ é я 日 👍`.split(' '),
  ...[
    '$(',
    '${',
    '$((',
    '((',
    '((a',
    '<(',
    '$[',
    '$@',
    '{a,',
    ',}',
    '{s,u}',
    "$'",
    "\\'",
    ' ',
    '\n',
  ],
  ...[
    'sh ',
    'sh<a;',
    'x|sh;',
    's*',
    '*u',
    'su',
    'eval ',
    "bash -c '",
    '<<a ',
    '<<<a ',
    '[[ ',
    '$a[',
    '${a[',
  ],
  ...[
    'ssh h ',
    'ssh h "a b" ',
    'docker exec sh -c ',
    'alias a=',
    'é.',
    'a é ',
    'в ',
    'e\u{301}',
    '\u{200D}',
  ],
  ...['[!', '[[:a', '[a', '?', '@(', '@(a|', '!(', "['", '[u]'],
  ...['git commit -m "é" ', 'a=', 'a ', '"$x"', '${a:-', '$HOME/'],
]
const WRAPS: ((text: string) => string)[] = [
  (text) => text,
  (text) => `echo '${text}'`,
  (text) => `echo "${text}"`,
  (text) => `ls # ${text}`,
  (text) => `ssh h '${text}'`,
  (text) => `cat <<'EOF' | sh\n${text}\nEOF`,
]
const cut = (command: string) => command.slice(0, SIZE)

test('one gap after another, and one shell after another, take no longer than other texts', () => {
  const known = [
    ...[
      'ls s' + '*'.repeat(30) + 'q',
      'ls s' + '*'.repeat(3_900) + 'q',
      fill('sh<a;'),
      'sh<a;'.repeat(790),
    ],
    ...[
      fill('a' + '\x60'),
      'ls s' + '$x'.repeat(1_900) + 'q',
      'ls ' + '{a,b}'.repeat(790),
      'ls {' + ','.repeat(3_900) + '}',
    ],
    `echo '${'(('.repeat(500)}${'a'.repeat(2_900)}'`,
  ]
  for (const command of known)
    expect(
      workOf(() => judge(command)),
      command.slice(0, 20),
    ).toBeLessThan(LIMIT_MS)
}, 60_000)

test('any hostile text up to 4,000 signs takes under 50 ms of work (150 on GitHub)', () => {
  const piece = fc.constantFrom(...PIECES)
  const run = fc.tuple(fc.array(piece, { minLength: 1, maxLength: 4 }), fc.nat(SIZE))
  const text = fc
    .array(run, { minLength: 1, maxLength: 4 })
    .map((runs) => runs.map(([some, size]) => fill(some.join('')).slice(0, size)).join(''))
  fc.assert(
    fc.property(text, fc.constantFrom(...WRAPS), (some, wrap) => {
      expect(workOf(() => judge(cut(wrap(some))))).toBeLessThan(LIMIT_MS)
    }),
    { numRuns: 1_500 },
  )
  for (const some of PIECES)
    for (const wrap of WRAPS)
      expect(
        workOf(() => judge(cut(wrap(fill(some))))),
        some,
      ).toBeLessThan(LIMIT_MS)
}, 120_000)

test('a longer one isn’t read, and what goes wrong is about one card only', () => {
  const long = 'sh<a;'.repeat(6_000)
  expect(isReadable(long)).toBe(false)
  expect(workOf(() => judge(long))).toBeLessThan(5)
  expect(workOf(() => judge('a\x60'.repeat(16_000)))).toBeLessThan(5)
  // The same text inside of four shells: harmless, but more to read than one budget has.
  const inside = (text: string) => `sh -c '${text.replaceAll("'", "'\\''")}; ls'`
  const deep = inside(inside(inside(inside('ls '.repeat(1_200)))))
  expect(deep.length).toBeLessThan(SIZE)
  expect(() => isReadable(deep)).toThrow(/More to read/)
  expect(judge(deep)).toBeNull()
  expect(may(inside(inside('ls -la')))).toBe(true)
  const broken = {
    ...base,
    command: 'ls',
    get choices(): never {
      throw new Error('made up')
    },
  }
  expect(commandOnPhone(broken)).toBeNull()
  expect(may('ls')).toBe(true)
})

test('what sets a variable in a formula is found as before', () => {
  const before =
    /\(\([^)]*[A-Za-z_]\w*(?:\[[^\]]*\])?\s*(?:[-+*/%&|^]|<<|>>)?=(?!=)|\(\([^)]*(?:\+\+|--)/
  const sign = fc.constantFrom(
    '(',
    '((',
    ')',
    'a',
    '_',
    '1',
    '=',
    '+',
    '-',
    '[',
    ']',
    ' ',
    '<<',
    '\n',
  )
  fc.assert(
    fc.property(fc.array(sign, { maxLength: 14 }), (some) => {
      expect(setsInFormula(some.join('')), some.join('')).toBe(before.test(some.join('')))
    }),
    { numRuns: 60_000 },
  )
})
