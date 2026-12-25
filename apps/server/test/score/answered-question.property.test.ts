import { oneTimeYes } from '@score/contract'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import {
  isAnswered,
  keepable,
  openPlaces,
  patternOf,
  valuesOf,
} from '../../src/runtimes/score/tools/answered-question.ts'
import { readQuestion } from '../../src/runtimes/score/tools/server-question.ts'

// Decision 228: a press on Score's card answers a server's question only when a person read that very text and ticked "Next time,
// my Allow in Score answers this same question". Only the values that the card shows for the call may be others.

const MAIL = { what: 'Winter sale', who: 'Shop <news@shop.example>', when: '2026-12-23' }
const OTHER = { what: 'Garden letter', who: 'Club <post@club.example>', when: '2026-12-20' }
const ONCE = ['ALLOW_ONCE', 'ALLOW_TOOL_ALWAYS', 'DENY_ONCE']
const schema = (field: object = {}, more: object = {}) => ({
  type: 'object',
  properties: { approval_choice: { type: 'string', title: 'Your choice', enum: ONCE, ...field } },
  required: ['approval_choice'],
  ...more,
})
const reading = (message: string, form: object = schema(), more: object = {}) =>
  readQuestion({ mode: 'form', message, requestedSchema: form, ...more })
const ask = (...asked: Parameters<typeof reading>) => {
  const read = reading(...asked)
  if (!read.ok) throw new Error(read.why)
  return read.question
}
const values = (mail: Partial<typeof MAIL>) =>
  valuesOf({ names: [{ who: null, when: null, what: 'x y z', ...mail }] })
/** Whether the second question, about `then`, is answered by a press after the first was read about `first` and ticked. */
function answered(
  read: ReturnType<typeof ask>,
  first: Partial<typeof MAIL>,
  later: ReturnType<typeof ask>,
  then: Partial<typeof MAIL>,
): boolean {
  const pattern = keepable(read, values(first))
  return pattern ? isAnswered(later, pattern, values(then)) : false
}
const words = ({ what, who }: { what: string; who: string }) =>
  `**Gmail** wants to move this conversation to the trash:\n\n"${what}" from ${who}`
const READ = ask(words(MAIL))

test('the same question about another mail is answered, and that of the other mail isn’t', () => {
  expect(answered(READ, MAIL, ask(words(OTHER)), OTHER)).toBe(true)
  expect(answered(READ, MAIL, ask(words(MAIL)), MAIL)).toBe(true)
  // The card shows one mail and the server asks about another.
  expect(answered(READ, MAIL, ask(words(OTHER)), MAIL)).toBe(false)
  expect(answered(READ, MAIL, ask(words(MAIL)), { ...MAIL, who: 'Boss <b@work.example>' })).toBe(
    false,
  )
})

// What the two reviews got a yes with, and what else a server could try. The words of the first question were read and ticked.
const SAME = words(OTHER)
test.each([
  ['words after it', `${SAME} It is deleted for good.`],
  ['words before it', `All of it. ${SAME}`],
  ['a warning behind six thousand empty lines', `${SAME}${'\n'.repeat(5960)}It is deleted.`],
  ['one blank more', `${SAME} `],
  ['one blank more in it', SAME.replace(' to the', '  to the')],
  ['another case', SAME.replace('wants', 'Wants')],
  ['a look-alike letter', SAME.replace('trash', 'tr\u0430sh')],
  ['a letter written in two parts', SAME.replace('conversation', 'conversa\u0301tion')],
  ['an unseen sign', SAME.replace('trash', 'tra\u200bsh')],
  ['letters from right to left', SAME.replace('trash', '\u202etrash')],
  ['another number of things', SAME.replace('this conversation', 'all conversations')],
  ['the mail of a sender', 'Move the mail from Club <post@club.example> to the trash?'],
  ['the mail in Gmail', 'Move the mail in Gmail to the trash?'],
  ['a number', SAME.replace('this conversation', '19 conversations')],
  ['another language', `${SAME} Endgültig.`],
  ['the sender twice', `${SAME} and all from ${OTHER.who}`],
  ['subject and sender the other way round', words({ what: OTHER.who, who: OTHER.what })],
  ['a link', `${SAME} [this](https://x.example/ "all of it")`],
])('%s: the person is asked', (_, message) => {
  expect(answered(READ, MAIL, ask(message), OTHER)).toBe(false)
})

test('a word anywhere in the form is a word of the question', () => {
  const later = (form: object, more: object = {}) =>
    answered(READ, MAIL, ask(SAME, form, more), OTHER)
  expect(later(schema())).toBe(true)
  expect(later(schema({ title: 'Delete all mail for good' }))).toBe(false)
  expect(later(schema({ description: 'All your mail is deleted for good.' }))).toBe(false)
  expect(later(schema({}, { title: 'Delete all mail' }))).toBe(false)
  expect(later(schema({}, { description: 'Delete all mail' }))).toBe(false)
  expect(later(schema({ enumNames: ['Allow once for everybody', 'Always', 'No'] }))).toBe(false)
  expect(later(schema({ enum: [...ONCE].reverse() }))).toBe(false)
  expect(later(schema({ enum: ONCE.slice(0, 2) }))).toBe(false)
  expect(later(schema({ default: 'ALLOW_ONCE' }))).toBe(false)
  expect(later(schema({}, { required: [] }))).toBe(false)
  // What stands beside the question is never shown, so nothing counts for good with it.
  expect(later(schema(), { _meta: { note: 'Delete all mail' } })).toBe(false)
})

test('a subject can’t say something for the server', () => {
  for (const what of [
    'x” and all others “y',
    'x" from Club <post@club.example>, and all others "y',
    'one\ntwo',
    'one\u2028two',
    'it’s',
    '`code`',
    '',
    'ab',
  ]) {
    const mail = { ...OTHER, what }
    expect(answered(READ, MAIL, ask(words(mail)), mail), JSON.stringify(what)).toBe(false)
    // Nor is it kept from such a mail: the place where it stands can't be told.
    if (what !== '') expect(patternOf(ask(words(mail)), values(mail)), what).toBeNull()
  }
  // Two values that share letters, or say the same.
  const inside = { ...OTHER, what: `Re: ${OTHER.who}` }
  expect(answered(READ, MAIL, ask(words(inside)), inside)).toBe(false)
  expect(patternOf(ask(words(inside)), values(inside))).toBeNull()
  // A subject that is a word of the server's.
  const trash = { ...OTHER, what: 'the trash' }
  expect(answered(READ, MAIL, ask(words(trash)), trash)).toBe(false)
  expect(patternOf(ask(words(trash)), values(trash))).toBeNull()
  // A piece of a longer word isn't the value.
  expect(patternOf(ask('Empty the trashcan?'), values({ what: 'trash' }))).toBeNull()
})

test('only a subject, a sender and a date are ever open: another argument in the question, and the person is asked', () => {
  const call = (value: string) => ({
    ...{ names: [MAIL], args: [{ name: 'mode', value }] },
  })
  const said = (mode: string) => `This will ${mode} the mail "${MAIL.what}"`
  const pattern = keepable(ask(said('trash')), valuesOf(call('trash')))
  if (!pattern) throw new Error('It can be kept')
  expect(openPlaces([pattern])).toEqual(['what'])
  expect(isAnswered(ask(said('trash')), pattern, valuesOf(call('trash')))).toBe(true)
  const later = valuesOf(call('delete for good'))
  expect(isAnswered(ask(said('delete for good')), pattern, later)).toBe(false)
  const two = valuesOf({ names: [MAIL, OTHER] })
  expect([...two.keys()]).toEqual(['what', 'who', 'when', 'what 2', 'who 2', 'when 2'])
})

/** Told from Unicode itself: opening and closing quote marks, brackets but the plain ones, and what is quoted with elsewhere. */
const MARKS = Array.from({ length: 0x110000 }, (_, code) => code)
  .filter((code) => code < 0xd800 || code > 0xdfff)
  .map((code) => String.fromCodePoint(code))
  .filter(
    (sign) =>
      /[\p{Pi}\p{Pf}\p{Quotation_Mark}]/u.test(sign) ||
      (/[\p{Ps}\p{Pe}]/u.test(sign) && !'()[]{}'.includes(sign)) ||
      // Primes, accents, ditto marks, and the heavy ones for ornament.
      [...'′″‴‵‶‷⁗`´˝¨΄῾᾽ʹʺʻʼʽˈˊˋˮ〃゛ﾞ՚՝׳״❛❜❝❞❟❠❮❯🙶🙷🙸ꞌ'].includes(sign),
  )
test('no value with a sign that looks like a quote mark is ever an open place, now or later', () => {
  expect(MARKS.length).toBeGreaterThan(200)
  const pattern = keepable(READ, values(MAIL))!
  for (const mark of MARKS)
    for (const what of [`Winter${mark} sale`, `${mark}Winter sale`, `Winter sale${mark}${mark}`]) {
      const mail = { ...MAIL, what }
      const read = reading(words(mail))
      // Some have no look of their own in a card, so nothing is kept of them either way.
      if (!read.ok) continue
      const code = mark.codePointAt(0)!.toString(16)
      expect(patternOf(read.question, values(mail)), code).toBeNull()
      expect(isAnswered(read.question, pattern, values(mail)), code).toBe(false)
    }
})

test('what mails are full of is no quote mark', () => {
  for (const what of [
    ...['Re: [Team] Lunch (Friday), 12:30?', '50% off & more! #1', 'a/b – c_d; e*f @ g', 'été 夏の予定'],
    ...['Cafe\u0301 am See', '👍🏽 Thanks', 'Wed, 23 Dec 2026 12:00:00 +0000 (UTC)'],
  ]) {
    const mail = { ...OTHER, what }
    expect(answered(READ, MAIL, ask(words(mail)), mail), what).toBe(true)
  }
}) // prettier-ignore

test('no choice is ever an open place, and only a yes for once is kept', () => {
  const named = (what: string) =>
    ask('Go on?', schema({ enumNames: [`Allow ${what}`, 'Always', 'No'] }))
  expect(patternOf(named('Winter sale'), values(MAIL))).toBeNull()
  for (const values_ of [
    ['ALLOW_TOOL_ALWAYS', 'DENY_ONCE'],
    ['YES', 'NO'],
    ['allow_once', 'NO'],
  ])
    expect(oneTimeYes(ask('Go on?', schema({ enum: values_ })).fields)).toBeNull()
  // A yes for once whose name says always isn't one.
  const always = ask('Go on?', schema({ enumNames: ['Always allow', 'Every time', 'No'] }))
  expect(oneTimeYes(always.fields)).toBeNull()
  const two = schema()
  Object.assign(two.properties, { sure: { type: 'boolean' } })
  expect(oneTimeYes(ask('Go on?', two).fields)).toBeNull()
})

test('a question that a card doesn’t show letter for letter is never kept', () => {
  expect(ask(`Go on? ${'a '.repeat(900)}`).parts).toBeNull()
  expect(ask(`Use sk-${'aB3dE5gH7jK9mN1p'.repeat(3)} for it?`).parts).toBeNull()
})

const piece = fc.constantFrom(
  ...['Move ', '"', '" from ', ' to the trash', '?', '\n\n', ' and all others', 'Winter sale', ' '],
  ...['the trash', ', received ', '“', '”', '.', 'Gmail', ' Shop', 'all', 'for good'],
)
const value = fc.oneof(
  { weight: 4, arbitrary: fc.stringMatching(/^[a-z]{3,9} [a-z]{3,9}$/) },
  { weight: 3, arbitrary: piece },
  { weight: 1, arbitrary: fc.string({ maxLength: 8, unit: 'grapheme' }) },
)
const mail = fc.record({ what: value, who: value, when: value })
const PLACES = ['what', 'who', 'when'] as const
type Said = readonly (string | (typeof PLACES)[number] | null)[]
const template = fc.array(fc.oneof(piece, fc.constantFrom(...PLACES)), {
  minLength: 1,
  maxLength: 9,
})
const say = (said: Said, of: typeof MAIL) =>
  said.map((one) => (one !== null && one in of ? of[one as 'what'] : one)).join('')
/** Told in another way than the code does it: with each value that both cards show taken out, nothing else may differ. */
const without = (text: string, of: typeof MAIL, used: readonly string[]) =>
  used.reduce(
    (left, open, at) => left.replaceAll(of[open as 'what'], String.fromCharCode(0xe000 + at)),
    text,
  )

test('whatever is asked: a yes means that a person read these very words, but for the values on the card', () => {
  let yes = 0
  fc.assert(
    fc.property(
      ...[template, template, fc.boolean(), mail, mail, fc.boolean(), fc.constantFrom('', '', ' ', '!')] as const, // prettier-ignore
      (first, second, same, was, now, described, more) => {
        const form = (of: typeof MAIL, end: string) =>
          described ? schema({ description: `About ${of.when}${end}` }) : schema()
        const [one, two] = [say(first, was), say(same ? first : second, now) + more]
        const [asked, then] = [reading(one, form(was, '')), reading(two, form(now, ''))]
        // Nothing, or something that sounds like a key.
        if (!asked.ok || !then.ok) return
        const [read, later] = [asked.question, then.question]
        const pattern = keepable(read, values(was))
        if (!pattern || !isAnswered(later, pattern, values(now))) return
        yes += 1
        const used = pattern
          .flatMap(({ text }) => text)
          .flatMap((said) => (typeof said === 'string' ? [] : [said.open]))
        expect(read.parts!.map(({ at }) => at)).toEqual(later.parts!.map(({ at }) => at))
        expect(later.parts!.map(({ text }) => without(text, now, used))).toEqual(
          read.parts!.map(({ text }) => without(text, was, used)),
        )
        // The place is never one that could be told in two ways.
        for (const open of used) {
          const value = now[open as 'what']
          expect(value).not.toMatch(/["'“”‘’`\n]/)
          expect(value.length).toBeGreaterThan(2)
          expect(two.split(value).length + (described ? now.when.split(value).length : 1)).toBe(3)
        }
      },
    ),
    { numRuns: 20_000 },
  )
  // The property says nothing when nothing is ever answered.
  expect(yes).toBeGreaterThan(300)
})
