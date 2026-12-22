import fc from 'fast-check'
import { expect, test } from 'vitest'
import { hostKeyOf } from '../../src/runtimes/score/tools/host-key.ts'
import {
  MODEL_NAME,
  modelName,
  nameTable,
  type ToolName,
} from '../../src/runtimes/score/tools/names.ts'

const shown = { address: 'https://tools.example/mcp', toolDigest: 'a'.repeat(64) }

test('a name is spelled with the letters every vendor takes', () => {
  expect(modelName('shell')).toBe('shell')
  expect(modelName('orch.start')).toBe('orch_start')
  expect(modelName({ serverId: 'example', name: 'issues/list' })).toBe('mcp_example_issues_list')
  expect(modelName('')).toBe('_')
  expect(modelName('é'.repeat(100))).toBe('_'.repeat(64))
})

test('a later tool with the same spelling gets a suffix, and the first keeps the plain name', () => {
  const own = 'mcp_example_read'
  const other = { serverId: 'example', name: 'read', ...shown }
  const table = nameTable([own, other, own])
  expect(table.toModel(own)).toBe(own)
  expect(table.toModel(other)).toMatch(/^mcp_example_read_[0-9a-f]{8}$/)
  expect(table.fromModel(own)).toBe(own)
  expect(table.fromModel(table.toModel(other)!)).toEqual(other)
  // The place where the server's name ends counts: `a_b` + `c` isn't `a` + `b_c`.
  const pair = [
    { serverId: 'a-b', name: 'c.d', ...shown },
    { serverId: 'a-b', name: 'c/d', ...shown },
  ]
  expect(new Set(pair.map((name) => nameTable(pair).toModel(name))).size).toBe(2)
})

test('the table gives back the address and the digest of the tool that was shown', () => {
  const old = { serverId: 'example', name: 'search', ...shown }
  const table = nameTable([old])
  // The server redefines the tool afterwards: a call of the older request still names the older tool.
  const now = { ...old, toolDigest: 'b'.repeat(64) }
  expect(table.fromModel(table.toModel(now)!)).toEqual(old)
  expect(nameTable([now]).fromModel('mcp_example_search')).toEqual(now)
})

test('a name outside the table is an unknown tool', () => {
  const table = nameTable(['orch.start'])
  for (const name of ['orch.start', 'shell', '', '__proto__', 'constructor', 'ORCH_START'])
    expect(table.fromModel(name), name).toBeNull()
  expect(table.toModel('shell')).toBeNull()
  expect(table.toModel({ serverId: 'orch', name: 'start' })).toBeNull()
})

// Few letters, so that many names meet once they are spelled.
const word = fc.oneof(
  fc.string({ unit: fc.constantFrom('a', '_', '.', '/', '-', 'é', '\u202e', '\n'), maxLength: 5 }),
  fc.string({ unit: 'binary', maxLength: 80 }),
  fc.constantFrom('a'.repeat(63), 'a'.repeat(64), 'a'.repeat(65), 'a'.repeat(200), 'mcp_a_a'),
)
const toolName: fc.Arbitrary<ToolName> = fc.oneof(
  word,
  fc.record({ serverId: word, name: word }).map((name) => ({ ...name, ...shown })),
)

test('nameTable is one to one, and every name in it is valid', () => {
  fc.assert(
    fc.property(fc.array(toolName, { maxLength: 40 }), (names) => {
      const different = [...new Map(names.map((name) => [JSON.stringify(name), name])).values()]
      // A model's own spelling, taken by an earlier tool, is the hardest neighbour.
      const table0 = nameTable(different)
      const all = [...different, ...different.map((name) => table0.toModel(name)!)]
      const table = nameTable(all)
      const spelt = new Map(all.map((name) => [JSON.stringify(name), table.toModel(name)!]))
      expect(new Set(spelt.values()).size).toBe(spelt.size)
      for (const name of all) {
        const model = table.toModel(name)!
        expect(model).toMatch(MODEL_NAME)
        expect(table.fromModel(model)).toEqual(name)
      }
    }),
    { numRuns: 300 },
  )
})

test('a host key holds scheme, host and port, and nothing else', () => {
  for (const [url, key] of [
    ['https://Example.COM/a?b#c', 'https://example.com:443'],
    ['http://example.com', 'http://example.com:80'],
    ['http://example.com:8080/', 'http://example.com:8080'],
    ['https://example.com:443', 'https://example.com:443'],
    ['https://bücher.example/', 'https://xn--bcher-kva.example:443'],
    ['https://user:word@example.com/', 'https://example.com:443'],
    ['http://[::1]:81/', 'http://[::1]:81'],
    ['http://0x7f.1/', 'http://127.0.0.1:80'],
    ['ftp://example.com/', null],
    ['file:///etc/passwd', null],
    ['javascript:alert(1)', null],
    ['example.com', null],
    ['https://', null],
    ['', null],
  ] as const)
    expect(hostKeyOf(url), url).toBe(key)
})

test('hostKeyOf never throws, and its key is the key of itself', () => {
  fc.assert(
    fc.property(fc.oneof(fc.webUrl(), fc.string({ unit: 'binary' })), (url) => {
      const key = hostKeyOf(url)
      if (key !== null) expect(hostKeyOf(key)).toBe(key)
    }),
    { numRuns: 300 },
  )
})
