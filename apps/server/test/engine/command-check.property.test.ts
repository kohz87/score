import { readFileSync } from 'node:fs'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import { z } from 'zod'
import { checkCommand } from '../../src/domain/engine/command-check/check.ts'
import { TOO_COMPLEX } from '../../src/domain/engine/command-check/score-patterns.ts'

const list = z
  .object({
    keys: z.array(z.object({ key: z.string(), matches: z.array(z.string()) })),
    disguised: z.array(z.string()),
  })
  .parse(
    JSON.parse(
      readFileSync(new URL('../fixtures/command-check/commands.json', import.meta.url), 'utf8'),
    ),
  )
const dangerous = [...list.keys.flatMap(({ matches }) => matches), ...list.disguised]
const hasHeredoc = (command: string): boolean => command.includes('<<')
/** A heredoc's last line must stand alone, so what closes the wrap goes on the next one. `$((` would be arithmetic. */
const closed = (command: string): string => (hasHeredoc(command) ? `${command}\n` : command)

/** A wrapper takes a program, no bracket, keyword or function. */
const startsPlain = (command: string): boolean => /^(?!if |for )[a-z][\w.-]* /.test(command)

const WRAPS: Record<string, (command: string) => string> = {
  'after another command': (command) => `true && ${command}`,
  'in $(…)': (command) => `echo $( ${closed(command)})`,
  'in a quoted $(…)': (command) => `echo "$( ${closed(command)})"`,
  'in sh -c': (command) => `sh -c '${command.replaceAll("'", "'\\''")}'`,
  // More spaces would change what a heredoc's text or a continuation line says.
  'more spaces': (command) => (/<<|\\\n/.test(command) ? command : command.replaceAll(' ', '   ')),
  // Forms the reader once took for data, or whose program it didn't look for.
  'after [[ as a word': (command) => `echo [[; ${closed(command)}; echo ]]`,
  'in ((…))': (command) => `((${closed(command)}))`,
  'in !(…)': (command) => `!( ${closed(command)})`,
  'after xargs': (command) => (startsPlain(command) ? `ls | xargs ${command}` : command),
  'after busybox': (command) => (startsPlain(command) ? `busybox ${command}` : command),
  'after flock': (command) => (startsPlain(command) ? `flock -w 5 a.lock ${command}` : command),
  'in watch': (command) => `watch -n 5 '${command.replaceAll("'", "'\\''")}'`,
  'a continuation line': (command) =>
    hasHeredoc(command) ? command : command.replace(' ', ' \\\n'),
}

test.each(Object.entries(WRAPS))('wrapping never makes a match go away: %s', (_name, wrap) => {
  for (const command of dangerous) {
    const plain = checkCommand(command)
    const wrapped = checkCommand(wrap(command))
    if (plain.kind === 'blocked') expect({ command, wrapped }).toEqual({ command, wrapped: plain })
    else if (plain.kind === 'match')
      expect({ command, keys: wrapped.kind === 'match' ? wrapped.keys : [] }).toEqual({
        command,
        keys: expect.arrayContaining([...plain.keys]) as unknown,
      })
  }
})

test('two wraps, one in the other, never make a match go away', () => {
  const wrap = fc.constantFrom(...Object.values(WRAPS))
  fc.assert(
    fc.property(fc.constantFrom(...dangerous), wrap, wrap, (command, inner, outer) => {
      expect(checkCommand(outer(inner(command))).kind).not.toBe('clear')
    }),
    { numRuns: 400 },
  )
})

const WORDS = [
  ...`rm -rf / ~ $HOME $( ) ( { } \` " ' \\ ; & && || | > >> < << <<EOF EOF <( >( $'a' $" * ? =`.split(
    ' ',
  ),
  ...'${x:-rm} ${ $(( )) [[ ]] if then fi case in esac eval sudo env -S bash -c # a=('.split(' '),
  ...['git push', '-f', 'find', '-delete', 'curl', '\n', '\u001b[31m', '\u200d', 'ｒｍ', '$IFS'],
]

test('it always answers, and never throws', () => {
  const answers = (command: string): void => {
    const check = checkCommand(command)
    expect(['clear', 'match', 'blocked']).toContain(check.kind)
    if (check.kind !== 'match') return
    expect(check.keys).toEqual([...new Set(check.keys)].sort())
    expect(check.keys.length).toBeGreaterThan(0)
  }
  const bytes = fc.uint8Array({ maxLength: 400 }).map((data) => Buffer.from(data).toString('utf8'))
  const words = fc.array(fc.constantFrom(...WORDS), { maxLength: 40 })
  fc.assert(fc.property(fc.string({ unit: 'binary', maxLength: 300 }), answers), { numRuns: 300 })
  fc.assert(fc.property(bytes, answers), { numRuns: 300 })
  fc.assert(
    fc.property(words, fc.constantFrom('', ' '), (some, glue) => answers(some.join(glue))),
    { numRuns: 1500 },
  )
})

test('a quote or bracket that is left open is a match, whatever stands before it', () => {
  const word = fc.stringMatching(/^[a-z]{1,8}$/).filter((text) => text !== 'case')
  fc.assert(
    fc.property(
      fc.array(word, { minLength: 1, maxLength: 6 }),
      fc.constantFrom("'", '"', '`', '$(', '${', '('),
      (some, open) => {
        const check = checkCommand(`echo ${some.join(' ')} ${open}x`)
        expect(check.kind === 'match' ? check.keys : []).toContain(TOO_COMPLEX)
      },
    ),
    { numRuns: 200 },
  )
})
