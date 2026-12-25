import { fitsFields } from '@score/contract'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import {
  NO_LINKS,
  NO_SECRETS,
  NOT_KNOWN,
  NOT_SIMPLE,
  readQuestion,
  WORDS_MAX,
} from '../../src/runtimes/score/tools/server-question.ts'

// What a server asks is text of somebody else: letters only, whole or marked as cut, and never a way to ask for a key.

const form = (properties: object, message = 'Go on?', more: object = {}) => ({
  ...{ mode: 'form', message },
  requestedSchema: { type: 'object', properties },
  ...more,
})
const read = (params: unknown) => {
  const answer = readQuestion(params)
  return answer.ok ? answer.question : answer.why
}

test('markdown becomes letters: a link shows where it goes, html stays html’s letters', () => {
  const said = read(
    form(
      { a: { type: 'boolean' } },
      '**Hi** [your bank](https://evil.example/x) <img src=x> `run`\u202e',
    ),
  )
  expect(said).toMatchObject({
    words: 'Hi your bank (https://evil.example/x) <img src=x> run\\u{202e}',
    cut: false,
  })
})

test('a password, a key, a code or a token is never asked for, however it is spelled', () => {
  const names = ['password', 'passWord', 'api_key', 'apiKey', 'access-token', 'otp', 'one time code', 'PIN', 'client secret', 'verificationCode', 'card number'] // prettier-ignore
  const place = fc.constantFrom('key', 'title', 'description', 'message')
  fc.assert(
    fc.property(fc.constantFrom(...names), place, (name, at) => {
      const field = {
        type: 'string',
        ...(at === 'title' || at === 'description' ? { [at]: name } : {}),
      }
      const params = form(
        { [at === 'key' ? name : 'value']: field },
        at === 'message' ? `Write your ${name} here` : 'Go on?',
      )
      expect(read(params)).toBe(NO_SECRETS)
    }),
  )
})

test('pages of its own, nested forms and choices nobody could tell apart are declined', () => {
  expect(read({ mode: 'url', message: 'Open', url: 'https://x.example' })).toBe(NO_LINKS)
  for (const property of [
    { type: 'object', properties: {} },
    { type: 'array', items: { type: 'string' } },
    { type: 'string', enum: ['A', 'a'] },
    { type: 'string', enum: ['a', 'b'], enumNames: ['Same', 'Same'] },
    { type: 'string', enum: ['a'], enumNames: ['x'.repeat(200)] },
    {},
  ])
    expect(read(form({ a: property }))).toBe(NOT_SIMPLE)
  for (const params of [
    null,
    7,
    {},
    form({}),
    form({ a: { type: 'boolean' } }, 'x', { mode: 'other' }),
  ])
    expect(read(params)).toBe(NOT_SIMPLE)
})

test('what Score doesn’t know how to show is declined, wherever it stands', () => {
  const yes = { type: 'boolean' }
  const one = { const: 'A', title: 'a' }
  for (const property of [
    { ...yes, note: 'All mail is deleted' },
    { ...yes, title: { text: 'All' } },
    { ...yes, description: ['All'] },
    { ...yes, enum: ['All'] },
    { ...yes, default: 'All of it' },
    { type: 'string', format: 'email' },
    { type: 'string', enum: ['A'], default: 'All of it' },
  ])
    expect(read(form({ a: property })), JSON.stringify(property)).toBe(NOT_KNOWN)
  // Two lists of choices, or a choice with more to it than a card shows.
  for (const property of [
    { type: 'string', enum: ['A'], enumNames: ['a'], oneOf: [{ ...one, title: 'All of it' }] },
    { type: 'string', oneOf: [{ ...one, note: 'All of it' }] },
    { type: 'string', oneOf: [{ ...one, description: 7 }] },
  ])
    expect(read(form({ a: property })), JSON.stringify(property)).toMatch(
      /^The (?:server|question)/,
    )
  expect(read(form({ a: yes }, 'Go on?', { note: 'All of it' }))).toBe(NOT_KNOWN)
  for (const more of [
    { note: 'All' },
    { title: 7 },
    { $schema: 'All of it' },
    { additionalProperties: {} },
  ])
    // prettier-ignore
    expect(
      read({
        ...{ mode: 'form', message: 'Go on?' },
        requestedSchema: { type: 'object', properties: { a: yes }, ...more },
      }),
      JSON.stringify(more),
    ).toBe(NOT_KNOWN)
})

test('all that a person could read of a form stands in its words', () => {
  const long = `Delete ${'every one of '.repeat(9)}them`
  const said = read({
    ...{ mode: 'form', message: '[Go](https://x.example/ "for good") on?' },
    requestedSchema: {
      ...{ type: 'object', title: 'Of the form', description: 'About the form' },
      properties: {
        a: {
          ...{ type: 'string', title: long, description: 'About the choice' },
          oneOf: [{ const: 'A', title: 'Yes', description: 'About a yes' }],
        },
        b: { type: 'string', default: 'So it goes' },
      },
    },
  })
  expect(said).toMatchObject({
    cut: false,
    words: `Go (https://x.example/ "for good") on?\n\nOf the form\n\nAbout the form\n\n${long}\n\nAbout the choice\n\nYes: About a yes\n\nSuggested: So it goes`,
  })
})

test('a warning behind thousands of empty lines is cut, and the question is marked as cut', () => {
  const said = readQuestion({
    ...{ mode: 'form', message: `Move this?${'\n'.repeat(5960)}` },
    requestedSchema: {
      type: 'object',
      properties: { a: { type: 'boolean', description: 'All your mail is deleted for good.' } },
    },
  })
  expect(said).toMatchObject({ ok: true, question: { cut: true, parts: null } })
})

test('whatever comes in, there is an answer in plain words or a question that a card can hold', () => {
  const property = fc.record(
    {
      type: fc.constantFrom('string', 'number', 'integer', 'boolean', 'object'),
      title: fc.string(),
      enum: fc.array(fc.string(), { maxLength: 12 }),
      enumNames: fc.array(fc.string(), { maxLength: 12 }),
      minimum: fc.double(),
      maxLength: fc.integer(),
    },
    { requiredKeys: ['type'] },
  )
  const params = fc.oneof(
    fc.anything(),
    fc.record({
      mode: fc.constantFrom('form', undefined),
      message: fc.string({ maxLength: 3000 }),
      requestedSchema: fc.record({
        type: fc.constant('object'),
        properties: fc.dictionary(fc.string({ maxLength: 12 }), property, { maxKeys: 7 }),
      }),
    }),
  )
  fc.assert(
    fc.property(params, (given) => {
      const answer = readQuestion(given)
      if (!answer.ok) {
        expect([NO_SECRETS, NOT_KNOWN, NOT_SIMPLE, NO_LINKS]).toContain(answer.why)
        return
      }
      const { words, fields } = answer.question
      expect(words.length).toBeLessThanOrEqual(WORDS_MAX)
      // Nothing without a look of its own is left in it.
      expect(words.replace(/[\n\t ]/g, '')).not.toMatch(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u)
      expect(fields.length).toBeGreaterThan(0)
      for (const field of fields) {
        if (field.kind !== 'choice') continue
        // “Always” never stands before a choice that counts once.
        const always = field.options.map((option) => option.always)
        expect(always).toEqual([...always].sort((a, b) => Number(a) - Number(b)))
      }
      // An answer to something else than was asked never fits.
      expect(fitsFields(fields, { 'not a field of it': true })).toBe(false)
    }),
    { numRuns: 2000 },
  )
})
