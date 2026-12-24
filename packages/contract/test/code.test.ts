import fc from 'fast-check'
import { describe, expect, test } from 'vitest'
import * as contract from '../src/index.ts'
import { asks, codeCases, requests } from './schemas-cases-code.ts'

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
    for (const [extra, what] of Object.entries(extras)) {
      // A message isn't sent to a folder's address, so it says which one was on the screen; the server looks at it anew.
      if (name === 'CodeAboutRequestSchema' && extra === 'folder') continue
      expect(takes(contract[name], { ...value, [extra]: what }), `${name} ${extra}`).toBe(false)
    }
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
})

type CodeEvent = Extract<
  contract.StreamEvent,
  { type: `code.${string}` | `line-comment.${string}` }
>
/** Compiles only while each event of Code holds texts called `id` and `folder`, and nothing else. */
type OnlyNames<Data> = Data extends { folder: string }
  ? [Exclude<keyof Data, 'id' | 'folder'>] extends [never]
    ? Data extends { [Name in keyof Data]: string }
      ? true
      : false
    : false
  : false

test('an event of Code holds an id and the folder and nothing else: the stream has unpaired readers (U4-1i)', () => {
  const onlyNames: {
    [Type in CodeEvent['type']]: OnlyNames<Extract<CodeEvent, { type: Type }>['data']>
  } = {
    'code.command.updated': true,
    'code.ask.updated': true,
    'code.folder.changed': true,
    'line-comment.upserted': true,
  }
  // Also one that is added later and not named here.
  const ours = contract.StreamEventSchema.options.filter((option) =>
    /code|comment|git/i.test(option.shape.type.value.replace('coding', '')),
  )
  expect(ours.map((option) => option.shape.type.value).sort()).toEqual(
    Object.keys(onlyNames).sort(),
  )
  const folder = 'agent:builder'
  // Everything the guarded routes tell of an ask, a command, a comment, a review and Git.
  const told = codeCases.flatMap(([, valid]) =>
    typeof valid === 'object' ? Object.entries(valid) : [],
  )
  const others = told.filter(([name]) => name !== 'id' && name !== 'folder')
  expect(others.map(([name]) => name)).toEqual(
    expect.arrayContaining([
      'card',
      'output',
      'piece',
      'text',
      'lineText',
      'path',
      'command',
      'state',
    ]),
  )
  for (const option of ours) {
    const type = option.shape.type.value
    const data = type === 'code.folder.changed' ? { folder } : { id: 'x1', folder }
    const event = { seq: 1, ts: '2026-12-23T00:00:00.000Z', type, data }
    expect(contract.StreamEventSchema.parse(event)).toEqual(event)
    for (const [name, value] of others)
      expect(takes(contract.StreamEventSchema, { ...event, data: { ...data, [name]: value } }), `${type} ${name}`).toBe(false) // prettier-ignore
    if (type !== 'code.folder.changed')
      for (const id of ['src/feed.ts', 'rm -rf build', 'a.b', 'ä', '', 'x'.repeat(101)])
        expect(takes(contract.StreamEventSchema, { ...event, data: { id, folder } }), id).toBe(false) // prettier-ignore
  }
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
