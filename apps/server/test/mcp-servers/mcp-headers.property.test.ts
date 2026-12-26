import fc from 'fast-check'
import { expect, test } from 'vitest'
import { headerFault, headerSays } from '../../src/fake/mcp-header-rules.ts'
import { callMcpTool } from '../../src/net/mcp-client.ts'
import { headerParams, headerValue, mirrored } from '../../src/net/mcp-headers.ts'
import { STATELESS_META } from '../../src/net/mcp-elicit.ts'
import { MadeUpServer, tool, type Json } from './mcp-servers-helpers.ts'

// The headers of protocol 2026-07-28 say what the message says, whatever is in it. Who checks them here shares no code with who
// makes them (`fake/mcp-header-rules.ts`).

const text = fc.oneof(
  fc.string({ unit: 'binary', maxLength: 40 }),
  fc.string({ maxLength: 40 }),
  fc.constantFrom(
    ...['', ' ', '\t', ' padded ', 'a\tb', 'x\r\nauthorization: Bearer stolen', '=?base64?=', 'null'],
    ...['=?base64?literal?=', '=?base64?YQ==?=', '=?BASE64?YQ==?=', 'Hello, 世界', '\u0000', '\u007f'],
  ),
) // prettier-ignore
const VALUES = {
  string: text,
  integer: fc.maxSafeInteger(),
  boolean: fc.boolean(),
}
interface Node {
  schema: Json
  args: fc.Arbitrary<unknown>
}
const leaf: fc.Arbitrary<Node> = fc
  .record({
    type: fc.constantFrom('string', 'integer', 'boolean'),
    header: fc.option(fc.stringMatching(/^[!#$%&'*+\-.^_`|~0-9A-Za-z]{1,12}$/)),
    orNull: fc.boolean(),
  })
  .map(({ type, header, orNull }) => ({
    schema: {
      type: orNull ? [type, 'null'] : type,
      ...(header === null ? {} : { 'x-mcp-header': header }),
    },
    args: fc.oneof(
      VALUES[type as keyof typeof VALUES],
      fc.constantFrom(null, undefined),
    ) as fc.Arbitrary<unknown>,
  }))
const name = fc.oneof(
  fc.string({ maxLength: 8 }).filter((one) => one !== '__proto__'),
  fc.constantFrom('x-mcp-header', 'type', 'properties', 'items', 'constructor'),
)
const inside = (nodes: fc.Arbitrary<Node>): fc.Arbitrary<Node> =>
  fc.dictionary(name, nodes, { maxKeys: 4, noNullPrototype: true }).map((children) => ({
    schema: {
      type: 'object',
      // A value, not a wish.
      default: { 'x-mcp-header': 'Not one' },
      properties: Object.fromEntries(Object.entries(children).map(([k, { schema }]) => [k, schema])), // prettier-ignore
    },
    args: fc.record(Object.fromEntries(Object.entries(children).map(([k, { args }]) => [k, args]))),
  }))
const some = inside(fc.oneof({ weight: 3, arbitrary: leaf }, inside(fc.oneof(leaf, inside(leaf)))))
const call = some.chain(({ schema, args }) => fc.record({ schema: fc.constant(schema), args, name: text })) // prettier-ignore

const named = (schema: unknown): string[] =>
  typeof schema === 'object' && schema !== null
    ? Object.values((schema as Json)['properties'] ?? {}).flatMap((one: Json) => [
        ...(typeof one['x-mcp-header'] === 'string' ? [one['x-mcp-header'].toLowerCase()] : []),
        ...named(one),
      ])
    : []

test('a server that checks by the rules takes every call, with any arguments and any schema that is allowed', async () => {
  let withParams = 0
  let doubled = 0
  await fc.assert(
    fc.asyncProperty(call, async ({ name, schema, args }) => {
      const names = named(schema)
      if (new Set(names).size !== names.length) {
        doubled += 1
        expect(headerParams(schema)).toBeNull()
        return
      }
      const server = new MadeUpServer()
      server.tools = [tool(name, { inputSchema: schema })]
      const target = {
        ...{ origin: 'https://tools.example', path: '/mcp', local: false },
        signIn: { authorization: 'Bearer mine' },
      }
      const answer = await callMcpTool(
        target,
        { name, args: args as Json, schema },
        new AbortController().signal,
        server.fake.net,
        { stateless: true, learned: () => {}, ask: () => Promise.reject(new Error('No')) },
      )
      expect(answer).toMatchObject({ kind: 'result' })
      const [sent, ...more] = server.asked
      expect(more).toEqual([])
      expect(sent!.headers['authorization']).toBe('Bearer mine')
      expect(headerSays(sent!.headers['mcp-name']!)).toBe(name)
      const params = Object.keys(sent!.headers).filter((one) => one.startsWith('mcp-param-'))
      withParams += params.length
      // Only the lines that belong there: no value made one of its own.
      expect(
        Object.keys(sent!.headers)
          .filter((one) => !params.includes(one))
          .sort(),
      ).toEqual([
        ...['accept', 'accept-encoding', 'authorization', 'connection', 'content-length'],
        ...['content-type', 'host', 'mcp-method', 'mcp-name', 'mcp-protocol-version', 'user-agent'],
      ])
    }),
    { numRuns: 400 },
  )
  // The search looked at something.
  expect(withParams).toBeGreaterThan(100)
  expect(doubled).toBeLessThan(200)
}, 60_000)

test('any text comes back from its header as it was, in one line of visible signs', () => {
  fc.assert(
    fc.property(text, (value) => {
      const header = headerValue(value)
      expect(header).toMatch(/^(?:[\x21-\x7e](?:[\t\x20-\x7e]*[\x21-\x7e])?)?$/)
      expect(headerSays(header)).toBe(value)
    }),
    { numRuns: 2000 },
  )
  // The examples of the specification.
  expect(headerValue('us-west1')).toBe('us-west1')
  expect(headerValue('Hello, 世界')).toBe('=?base64?SGVsbG8sIOS4lueVjA==?=')
  expect(headerValue(' padded ')).toBe('=?base64?IHBhZGRlZCA=?=')
  expect(headerValue('=?base64?literal?=')).toBe('=?base64?PT9iYXNlNjQ/bGl0ZXJhbD89?=')
  expect(headerValue('')).toBe('')
})

test('a header that isn’t the argument’s, or is missing, is found by the check', () => {
  const schema = { type: 'object', properties: { a: { type: 'integer', 'x-mcp-header': 'A' } } }
  const message = {
    ...{ jsonrpc: '2.0', id: 1, method: 'tools/call' },
    params: { name: 't', arguments: { a: 42 }, _meta: STATELESS_META },
  }
  const right: Record<string, string> = {
    accept: 'application/json, text/event-stream',
    ...mirrored(JSON.stringify(message), headerParams(schema)!),
  }
  const check = (headers: Record<string, string>) => headerFault({ headers, message }, () => schema)
  expect(check(right)).toBeNull()
  for (const name of Object.keys(right).filter((one) => one !== 'accept')) {
    const without = Object.fromEntries(Object.entries(right).filter(([one]) => one !== name))
    expect(check(without)).toMatchObject({ code: -32020 })
    expect(check({ ...right, [name]: `${right[name]}0` })).toMatchObject({ code: -32020 })
  }
  expect(check({ ...right, 'mcp-param-other': 'x' })).toMatchObject({ code: -32020 })
})

const at = (inner: Json): Json => ({ type: 'object', properties: { a: inner } })
const wish = (header: unknown, type: unknown = 'string') => ({ type, 'x-mcp-header': header })
test.each<[string, Json]>([
  ['an empty name', at(wish(''))],
  ['a name with a space', at(wish('My Region'))],
  ['a name with a line end', at(wish('A\r\nB'))],
  ['a name with a colon', at(wish('A:'))],
  ['a name that is no text', at(wish(7))],
  ['a number', at(wish('A', 'number'))],
  ['an object', at(wish('A', 'object'))],
  ['two types', at(wish('A', ['string', 'integer']))],
  ['no type', at({ 'x-mcp-header': 'A' })],
  ['the arguments themselves', { type: 'object', 'x-mcp-header': 'A' }],
  ['the same name twice', { type: 'object', properties: { a: wish('Ab'), b: at(wish('aB')) } }],
  ['items', at({ type: 'array', items: wish('A') })],
  ['items with properties', at({ type: 'array', items: at(wish('A')) })],
  ...['oneOf', 'anyOf', 'allOf', 'prefixItems'].map((word): [string, Json] => [word, { type: 'object', [word]: [at(wish('A'))] }]),
  ...['not', 'if', 'then', 'else', 'additionalProperties'].map((word): [string, Json] => [word, { type: 'object', [word]: at(wish('A')) }]),
  ['a reference', { ...at({ $ref: '#/$defs/r' }), $defs: { r: wish('A') } }],
  ['a pattern', { type: 'object', patternProperties: { '^x': wish('A') } }],
])('%s: a wish for a header that isn’t allowed makes the tool one that Score can’t use', (_, schema) => {
  expect(headerParams(schema)).toBeNull()
}) // prettier-ignore
