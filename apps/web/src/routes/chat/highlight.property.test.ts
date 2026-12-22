import fc from 'fast-check'
import { expect, test } from 'vitest'
import { tokenize } from './highlight.ts'

// RT.U1-11: colouring never changes, drops or repeats a character of the code, whatever is written in it.
const LANGUAGES = 'ts py sh sql go rust yaml json css html svg diff'.split(' ')
const piece = fc.oneof(
  fc.string({ maxLength: 12 }),
  fc.constantFrom(
    ...['<', '</', '>', '<!--', '-->', '<!', '/>', '="', "'", '`', '\\', '/*', '*/', '#fff', '//'],
    ...[
      '--- a',
      '+++ b',
      '@@ -1 +1 @@',
      '+x',
      '-x',
      '\n',
      '\r\n',
      'a:',
      '@media',
      '😀',
      '\t',
      '0x1f',
    ],
  ),
)

test('the coloured pieces of any text, joined, are that text', () => {
  fc.assert(
    fc.property(
      fc.constantFrom(...LANGUAGES),
      fc.array(piece, { maxLength: 30 }),
      (language, pieces) => {
        const code = pieces.join('')
        const joined = tokenize(code, language)
          .map((token) => token.text)
          .join('')
        expect(joined).toBe(code)
      },
    ),
    { numRuns: 200 },
  )
})

const of = (code: string, language: string, type: string) =>
  tokenize(code, language)
    .filter((token) => token.type === type)
    .map((token) => token.text)

test('HTML, a change, YAML and CSS are coloured', () => {
  expect(of('<a href="x">hi</a>', 'html', 'string')).toEqual(['"x"'])
  expect(of('<a href="x">hi</a>', 'html', 'number')).toEqual(['href'])
  expect(of(' a\n-b\n+c\n', 'diff', 'removed').join('').trim()).toBe('-b')
  expect(of(' a\n-b\n+c\n', 'diff', 'added').join('').trim()).toBe('+c')
  expect(of('name: check\nport: 80', 'yaml', 'keyword')).toEqual(['name', 'port'])
  expect(of('.card { color: #1d1f24; }', 'css', 'number')).toEqual(['#1d1f24'])
})
