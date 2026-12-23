import fc from 'fast-check'
import { describe, expect, test } from 'vitest'
import * as contract from '../src/index.ts'
import {
  appCases,
  files,
  fromFile,
  messagesIn,
  messagesOut,
  refreshes,
} from './schemas-cases-apps.ts'

describe.each(appCases)('%s', (name, valid, invalid) => {
  const schema = contract[name]
  test('round-trips a valid JSON fixture', () => {
    expect(schema.parse(JSON.parse(JSON.stringify(valid)))).toEqual(valid)
  })
  test('rejects an invalid fixture', () => {
    expect(schema.safeParse(invalid).success).toBe(false)
  })
})

const takes = (schema: { safeParse: (value: unknown) => { success: boolean } }, value: unknown) =>
  schema.safeParse(value).success

test('every message, file and refresh goes there and back, and there are no others', () => {
  const types = (
    schema: typeof contract.AppMessageInSchema | typeof contract.AppMessageOutSchema,
  ) => schema.options.map((option) => option.shape.type.value)
  expect(types(contract.AppMessageInSchema)).toEqual(messagesIn.map(({ type }) => type))
  expect(types(contract.AppMessageOutSchema)).toEqual(messagesOut.map(({ type }) => type))
  for (const [schema, values] of [
    [contract.AppMessageInSchema, messagesIn],
    [contract.AppMessageOutSchema, messagesOut],
    [contract.AppFileSchema, files],
    [contract.AppRefreshSchema, refreshes],
  ] as const)
    for (const value of values)
      expect(schema.parse(JSON.parse(JSON.stringify(value)))).toEqual(value)
})

test('no message and no request names an app, a chat, an address, an author or the page itself (U3-2d)', () => {
  const extras = { appId: 'app-2', roomId: 'room-2', url: 'https://x.invalid', by: 'you', html: '<p>', version: 1, state: 'accepted', runId: 'run-1' } // prettier-ignore
  const requests = [
    ...messagesIn.map((message) => [contract.AppMessageInSchema, message] as const),
    [contract.AppCheckRequestSchema, fromFile] as const,
    [contract.AppCreateRequestSchema, fromFile] as const,
    [contract.AppVersionRequestSchema, fromFile] as const,
    [contract.AppPatchSchema, { asksModel: true }] as const,
    [contract.AppStateRequestSchema, { state: 1 }] as const,
    [contract.AppRefreshRequestSchema, { why: 'asked' }] as const,
    [contract.AppAskRequestSchema, { version: 1, prompt: 'x' }] as const,
  ]
  for (const [schema, value] of requests) {
    expect(takes(schema, value)).toBe(true)
    for (const [name, extra] of Object.entries(extras))
      if (!(name in value))
        expect(takes(schema, { ...value, [name]: extra }), `${JSON.stringify(value)} ${name}`).toBe(false) // prettier-ignore
  }
  // A typed page is one of the message the request names, by its block; the request never holds its text.
  for (const schema of [
    contract.AppCheckRequestSchema,
    contract.AppCreateRequestSchema,
    contract.AppVersionRequestSchema,
  ]) {
    // prettier-ignore
    const typed = (file: object) => takes(schema, { ...fromFile, etag: null, file })
    expect(typed(files[2]!)).toBe(true)
    expect(typed({ ...files[2]!, messageId: 'message-2' })).toBe(false)
    expect(typed({ ...files[2]!, code: '<p>' })).toBe(false)
    expect(typed({ kind: 'typed', block: 1 })).toBe(false)
  }
  // The server makes the job of a schedule; nobody ties an app to a job by its id.
  expect(takes(contract.AppPatchSchema, { refresh: { job: 'job-1' } })).toBe(false)
  expect(takes(contract.AppPatchSchema, { refresh: { schedule: '0 8 * * 1', timezone: 'UTC' } })).toBe(true) // prettier-ignore
})

test('the limits hold at both ends', () => {
  const at = (schema: Parameters<typeof takes>[0], yes: unknown[], no: unknown[]) => {
    for (const value of yes) expect(takes(schema, value)).toBe(true)
    for (const value of no) expect(takes(schema, value)).toBe(false)
  }
  const nested = (depth: number) => JSON.parse('['.repeat(depth) + ']'.repeat(depth)) as unknown
  // The quotation marks count, and so does each byte of a letter.
  at(contract.AppStateValueSchema, ['x'.repeat(65_534), 'ä'.repeat(32_767)], ['x'.repeat(65_535), 'ä'.repeat(32_768)]) // prettier-ignore
  at(contract.AppDataValueSchema, ['x'.repeat(1_048_574)], ['x'.repeat(1_048_575)])
  at(contract.AppStateValueSchema, [nested(100)], [nested(101), nested(30_000)])
  at(contract.AppAskRequestSchema, [{ version: 1, prompt: 'x'.repeat(16_000) }], [{ version: 1, prompt: 'x'.repeat(16_001) }, { version: 1, prompt: ' \n' }, { version: 0, prompt: 'x' }]) // prettier-ignore
  at(contract.AppNameSchema, ['x'.repeat(80)], ['x'.repeat(81), ''])
  const limit = (tokensPerDay: unknown, moneyPerDay: unknown = null) => ({
    tokensPerDay,
    moneyPerDay,
  })
  at(contract.AppLimitsSchema, [limit(1), limit(100_000_000, 0.01), limit(1, 10_000)], [limit(0), limit(1.5), limit(100_000_001), limit('1'), limit(NaN), limit(1, 0), limit(1, 10_001), limit(1, Infinity)]) // prettier-ignore
})

test('whatever an app sends, reading it never fails: it comes out as plain JSON or is refused', () => {
  const loop: Record<string, unknown> = {}
  loop.self = loop
  for (const state of [loop, 1n, undefined, () => 1, Symbol('x')])
    expect(takes(contract.AppMessageInSchema, { type: 'save', state })).toBe(false)
  const throws = {
    get x(): never {
      throw new Error('no')
    },
  }
  expect(takes(contract.AppStateValueSchema, throws)).toBe(false)
  fc.assert(
    fc.property(
      fc.anything({
        withDate: true,
        withMap: true,
        withBigInt: true,
        withNullPrototype: true,
        withSparseArray: true,
        withTypedArray: true,
      }),
      (sent) => {
        // prettier-ignore
        contract.AppMessageInSchema.safeParse(sent)
        const read = contract.AppStateValueSchema.safeParse(sent)
        if (!read.success) return
        expect(JSON.stringify(read.data)).toBe(JSON.stringify(sent))
        expect(contract.AppStateValueSchema.parse(read.data)).toEqual(read.data)
      },
    ),
    { numRuns: 500 },
  )
  // A key of this name is a key like any other and changes no prototype.
  const own = contract.AppStateValueSchema.parse(JSON.parse('{"__proto__":{"admin":true}}'))
  expect(Object.keys(own as object)).toEqual(['__proto__'])
  expect((own as { admin?: boolean }).admin).toBe(undefined)
})

test('a name is one line of 1 to 80 characters, and reading it again changes nothing', () => {
  fc.assert(
    fc.property(fc.string({ unit: 'binary', maxLength: 90 }), (typed) => {
      const read = contract.AppNameSchema.safeParse(typed)
      if (!read.success) return
      expect(read.data).toMatch(/^[^\p{Cc}]{1,80}$/su)
      expect(contract.AppNameSchema.parse(read.data)).toBe(read.data)
    }),
    { numRuns: 200 },
  )
})

test('U3-9b: a name shows all it has: nothing hidden, nothing that turns letters around, and an emoji stays whole', () => {
  const read = (name: string) => contract.AppNameSchema.safeParse(name).data
  expect(read('invoice\u202Egnp.exe')).toBe('invoicegnp.exe')
  expect(read('time\u200Br\u2066')).toBe('timer')
  expect(read(' two\u2028 lines\n')).toBe('two lines')
  for (const empty of ['', ' ', '\u200B', '\u3164\uFEFF', '\u2800\u00AD', '\u202E'])
    expect(read(empty), JSON.stringify(empty)).toBeUndefined()
  for (const whole of ['👩‍💻 costs', '❤️ week', '👍🏽', 'Ä 数 שלום']) expect(read(whole)).toBe(whole)
  const piece = fc.constantFrom('a', ' ', '\u202E', '\u200D', '\uFE0F', '👩', '💻', '🏽', '\u200B', '\u3164', '\uD83D', '\0') // prettier-ignore
  fc.assert(
    fc.property(fc.array(piece, { maxLength: 30 }), (pieces) => {
      const seen = contract.seenLine(pieces.join(''))
      expect(contract.seenLine(seen)).toBe(seen)
      expect(seen).not.toMatch(/[\u202E\u200B\u3164\n]|^\u200D|^\uFE0F|\u200D$/u)
      expect(seen.isWellFormed()).toBe(true)
    }),
    { numRuns: 500 },
  )
})
