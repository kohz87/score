import fc from 'fast-check'
import { expect, test } from 'vitest'
import { helpMismatch } from '../../src/runtimes/coding/help-check.ts'

// Fixed bug (3.7.7 review, 729a2001): every entry of a flag must pass, and a column-0 section ends the last entry, so
// text under `Commands:` can never vouch for a flag whose own entry lost its words.

const word = fc.stringMatching(/^[a-z]{3,10}$/)
const flagName = word.map((w) => `--${w}`)
const phrases = fc.array(word, { minLength: 1, maxLength: 3 })

const declare = (flag: string, words: string[]) => ({
  args: ['--help'],
  flags: [{ flag, phrases: words }],
})

test('an entry holding the declared phrases passes, however the text wraps', () => {
  fc.assert(
    fc.property(flagName, phrases, fc.boolean(), (flag, words, wrap) => {
      const body = wrap ? words.join('\n      ') : words.join(' ')
      const help = `Options:\n  ${flag} <value>  ${body}\n  --other  something\n`
      expect(helpMismatch(help, declare(flag, words))).toBeNull()
    }),
    { numRuns: 60 },
  )
})

test('a second entry that starts with the flag but lacks the phrases fails the flag', () => {
  fc.assert(
    fc.property(flagName, phrases, (flag, words) => {
      const help = `Options:\n  ${flag}  ${words.join(' ')}\n  --other  text\n      ${flag} wraps here without them\n`
      expect(helpMismatch(help, declare(flag, words))).toBe(flag)
    }),
    { numRuns: 60 },
  )
})

test('text under a column-0 section never counts as part of the last entry', () => {
  fc.assert(
    fc.property(flagName, phrases, (flag, words) => {
      const help = `Options:\n  ${flag}  no words here\nCommands:\n  help  ${words.join(' ')}\n`
      expect(helpMismatch(help, declare(flag, words))).toBe(flag)
    }),
    { numRuns: 60 },
  )
})

test('a flag missing from the help is reported by name', () => {
  fc.assert(
    fc.property(flagName, phrases, (flag, words) => {
      expect(helpMismatch('Options:\n  --zzz-unrelated  x\n', declare(flag, words))).toBe(flag)
    }),
    { numRuns: 40 },
  )
})
