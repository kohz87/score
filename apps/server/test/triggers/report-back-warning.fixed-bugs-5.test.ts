import fc from 'fast-check'
import { expect, test } from 'vitest'
import { reportBackWarning } from '../../src/domain/triggers/report-back.ts'

// Fixed-bugs-5 (3.5.0 review, commits 8942a97d, 23f81a24, 956e205b, 5abd88a8, 37bb0625, 25b4db8a): the report-back tool
// warning reads whole words of the name, uses an allowlist and excuses a soft verb only when its own phrase ends in a
// reporting thing. Properties over made-up tool names.

const WARNING = /may change things/
const DEFAULT = { numRuns: 100 }

type Style = 'snake' | 'kebab' | 'dot' | 'camel'
const cap = (word: string) => word.charAt(0).toUpperCase() + word.slice(1)
function join(words: string[], style: Style): string {
  if (style === 'snake') return words.join('_')
  if (style === 'kebab') return words.join('-')
  if (style === 'dot') return words.join('.')
  return words[0]! + words.slice(1).map(cap).join('')
}
const style = fc.constantFrom<Style>('snake', 'kebab', 'dot', 'camel')

const CHANGING = [
  'delete',
  'remove',
  'close',
  'merge',
  'assign',
  'deploy',
  'publish',
  'pay',
  'transfer',
  'refund',
]
const REPORTING = [
  'comment',
  'note',
  'message',
  'reply',
  'review',
  'feedback',
  'reaction',
  'status',
  'notify',
]
const MADE_TO_REPORT = ['comment', 'note', 'message', 'reply', 'review', 'feedback', 'reaction']
const SOFT = ['create', 'add', 'update', 'set', 'submit', 'leave']
const PLACES = ['issue', 'pr', 'ticket', 'task', 'card', 'job', 'thread']
const UNKNOWN = ['funds', 'tweet', 'email', 'dataset', 'sprocket', 'wire', 'launch']

test('a name holding a changing verb as a whole word always warns, in any naming style and with any reporting words', () => {
  fc.assert(
    fc.property(
      fc.constantFrom(...CHANGING),
      fc.array(fc.constantFrom(...REPORTING, ...PLACES), { maxLength: 3 }),
      fc.nat(3),
      style,
      (verb, others, at, how) => {
        const parts = [...others]
        parts.splice(Math.min(at, parts.length), 0, verb)
        expect(reportBackWarning(join(parts, how)), join(parts, how)).toMatch(WARNING)
      },
    ),
    DEFAULT,
  )
})

test('a word outside the reporting vocabulary and the places a report goes makes the name warn (allowlist, not a risky-word list)', () => {
  fc.assert(
    fc.property(
      fc.constantFrom(...UNKNOWN),
      fc.constantFrom(...REPORTING),
      fc.boolean(),
      style,
      (unknown, reporting, first, how) => {
        const parts = first ? [unknown, reporting] : [reporting, unknown]
        expect(reportBackWarning(join(parts, how)), join(parts, how)).toMatch(WARNING)
      },
    ),
    DEFAULT,
  )
})

test('a soft verb with places and a made-to-report thing at the end of its phrase is a reporting tool', () => {
  fc.assert(
    fc.property(
      fc.constantFrom(...SOFT),
      fc.array(fc.constantFrom(...PLACES), { maxLength: 2 }),
      fc.constantFrom(...MADE_TO_REPORT),
      style,
      (verb, places, thing, how) => {
        const name = join([verb, ...places, thing], how)
        expect(reportBackWarning(name), name).toBeUndefined()
      },
    ),
    DEFAULT,
  )
})

test('a soft verb whose phrase ends in anything else (an issue, a status) may change things', () => {
  fc.assert(
    fc.property(
      fc.constantFrom(...SOFT),
      fc.array(fc.constantFrom(...PLACES), { maxLength: 2 }),
      fc.constantFrom('issue', 'ticket', 'task', 'card', 'job', 'status'),
      style,
      (verb, places, end, how) => {
        const name = join([verb, ...places, end], how)
        expect(reportBackWarning(name), name).toMatch(WARNING)
      },
    ),
    DEFAULT,
  )
})

test('a soft verb is not excused by a reporting thing that belongs to a different phrase', () => {
  fc.assert(
    fc.property(
      fc.constantFrom(...SOFT),
      fc.constantFrom(...MADE_TO_REPORT),
      fc.constantFrom('and', 'then'),
      fc.constantFrom(...SOFT),
      fc.constantFrom('issue', 'ticket', 'task'),
      (first, thing, link, second, end) => {
        const name = [first, thing, link, second, end].join('_')
        expect(reportBackWarning(name), name).toMatch(WARNING)
      },
    ),
    DEFAULT,
  )
})

test('post and send must send a report, a status or go to a conversation; anything else warns', () => {
  fc.assert(
    fc.property(
      fc.constantFrom('post', 'send'),
      fc.constantFrom('pr', 'job', 'request', 'ticket', 'card'),
      style,
      (verb, thing, how) => {
        const name = join([verb, thing], how)
        expect(reportBackWarning(name), name).toMatch(WARNING)
        expect(reportBackWarning(join([verb, 'status'], how)), verb).toBeUndefined()
        expect(reportBackWarning(join([verb, 'message'], how)), verb).toBeUndefined()
        expect(reportBackWarning(join([verb, 'to', 'channel'], how)), verb).toBeUndefined()
      },
    ),
    DEFAULT,
  )
})

test('the verdict does not depend on the naming style: snake, kebab, dotted and camelCase read as the same words', () => {
  const vocabulary = [
    ...CHANGING,
    ...REPORTING,
    ...SOFT,
    ...PLACES,
    ...UNKNOWN,
    'post',
    'send',
    'and',
  ]
  fc.assert(
    fc.property(
      fc.array(fc.constantFrom(...vocabulary), { minLength: 1, maxLength: 5 }),
      (parts) => {
        const base = reportBackWarning(join(parts, 'snake'))
        for (const how of ['kebab', 'dot', 'camel'] as const)
          expect(reportBackWarning(join(parts, how)), join(parts, how)).toBe(base)
      },
    ),
    DEFAULT,
  )
})

test('a name with no words in it warns, and the verdict is always the one warning or none', () => {
  fc.assert(
    fc.property(fc.stringMatching(/^[^a-zA-Z0-9]{0,8}$/), (name) => {
      expect(reportBackWarning(name)).toMatch(WARNING)
    }),
    DEFAULT,
  )
  fc.assert(
    fc.property(fc.string({ maxLength: 40 }), (name) => {
      const verdict = reportBackWarning(name)
      expect(verdict === undefined || WARNING.test(verdict)).toBe(true)
    }),
    DEFAULT,
  )
})
