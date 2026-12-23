import fc from 'fast-check'
import { describe, expect, test } from 'vitest'
import * as contract from '../src/index.ts'
import { asks, codeAskUpdated, codeCases, requests } from './schemas-cases-code.ts'

describe.each(codeCases)('%s', (name, valid, invalid) => {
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

test('no request says who asks, which folder key or run it is, or that it was allowed (U4-1d)', () => {
  const extras = { by: 'you', folder: 'agent:x', key: 'x', runId: 'r', state: 'allowed', force: true, always: true, address: 'https://x.invalid' } // prettier-ignore
  const named = Object.keys(contract).filter((name) =>
    /^(?:Code|Git).*(?:Request|Patch|AskAnswer)Schema$|^CodeAuthorSchema$/.test(name),
  )
  expect(requests.map(([name]) => name).sort()).toEqual(named.sort())
  for (const [name, value] of requests) {
    expect(takes(contract[name], value), name).toBe(true)
    for (const [extra, what] of Object.entries(extras))
      expect(takes(contract[name], { ...value, [extra]: what }), `${name} ${extra}`).toBe(false)
  }
})

test('a card holds nothing that its kind doesn’t name, so nothing is shown that isn’t said (U4-1e)', () => {
  expect(asks.map(({ kind }) => kind)).toEqual(contract.CodeAskKindSchema.options)
  for (const ask of asks) {
    expect(contract.CodeAskSchema.parse(ask)).toEqual(ask)
    for (const other of asks)
      expect(takes(contract.CodeAskSchema, { ...ask, card: other.card })).toBe(ask === other)
    expect(takes(contract.CodeAskSchema, { ...ask, card: { ...ask.card, hint: 'x' } })).toBe(false)
  }
  // The stream isn't kept from every browser, so its event has no card.
  expect(contract.CodeAskUpdatedSchema.parse({ ...asks[0], ...codeAskUpdated })).toEqual(codeAskUpdated) // prettier-ignore
})

test('a line is one line of at most 8 KB, and comes through as it was typed', () => {
  const line = (text: string) => takes(contract.CodeCommandRequestSchema, { line: text })
  expect([line('x'.repeat(8192)), line('x'.repeat(8193))]).toEqual([true, false])
  expect([line('ä'.repeat(4096)), line('ä'.repeat(4097))]).toEqual([true, false])
  fc.assert(
    fc.property(fc.string({ unit: 'binary', maxLength: 40 }), (text) => {
      const read = contract.CodeCommandRequestSchema.safeParse({ line: text })
      expect(read.success).toBe(/\S/.test(text) && !/[\n\r\0]/.test(text) && text.isWellFormed())
      if (read.success) expect(read.data.line).toBe(text)
    }),
    { numRuns: 300 },
  )
})

test('a branch of a request is never an option and has no space or control character', () => {
  fc.assert(
    fc.property(
      fc.oneof(
        fc.string({ unit: 'binary', maxLength: 20 }),
        fc.constantFrom('-f', '--force', 'a b', 'a\n', 'a\0', '', 'x'.repeat(201), 'main'),
      ),
      (name) => {
        const taken = takes(contract.GitBranchNameSchema, name)
        expect(taken).toBe(name.length > 0 && name.length <= 200 && !/^-|\s|\p{Cc}/u.test(name))
      },
    ),
    { numRuns: 300 },
  )
})
