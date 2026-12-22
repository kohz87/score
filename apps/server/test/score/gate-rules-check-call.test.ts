import fc from 'fast-check'
import { expect, test } from 'vitest'
import { checkCall } from '../../src/runtimes/score/tools/check-call.ts'
import { callDigest } from '../../src/runtimes/score/tools/digest.ts'
import { nameTable } from '../../src/runtimes/score/tools/names.ts'

const mcp = {
  serverId: 'example',
  name: 'search',
  address: 'https://tools.example/mcp',
  toolDigest: 'a'.repeat(64),
}
const BUILT_IN = ['shell', 'read_file', 'search_files', 'write_file', 'edit_file', 'web_fetch']
const table = nameTable([...BUILT_IN, 'orch.start', mcp])
const check = (name: string, args: unknown) => checkCall(name, args, table)
const textOf = (name: string, args: unknown) => {
  const checked = check(name, args)
  return checked.ok ? 'ok' : checked.text
}

test('each tool gets its checked call, with the defaults written out', () => {
  const edit = { path: 'a', old: 'b', new: '' }
  for (const [name, args, call] of [
    ['shell', { command: 'ls' }, { tool: 'shell', command: 'ls', timeoutMs: 120_000 }],
    ['read_file', { path: 'a' }, { tool: 'read_file', path: 'a', offset: 1, limit: 2000 }],
    ['search_files', { pattern: 'x' }, { tool: 'search_files', pattern: 'x', path: '.' }],
    ['write_file', { path: 'a', text: '' }, { tool: 'write_file', path: 'a', text: '' }],
    ['edit_file', edit, { tool: 'edit_file', ...edit }],
    ['web_fetch', { url: 'https://a.example' }, { tool: 'web_fetch', url: 'https://a.example' }],
    ['orch_start', { a: [1] }, { tool: 'own', name: 'orch.start', args: { a: [1] } }],
    ['mcp_example_search', { q: 'x' }, { tool: 'mcp', ...mcp, args: { q: 'x' } }],
  ] as const)
    expect(check(name, args)).toEqual({ ok: true, call })
})

test('a tool outside the table does not exist', () => {
  for (const name of ['orch.start', 'Shell', '', 'constructor', '__proto__', 'mcp_example_other'])
    expect(textOf(name, {})).toBe('There is no tool with this name.')
  // A tool of a server that is called like a built-in one stays a tool of the server.
  const other = nameTable([{ ...mcp, name: 'shell' }])
  expect(checkCall('mcp_example_shell', { command: 1 }, other)).toMatchObject({
    call: { tool: 'mcp', name: 'shell' },
  })
})

test('the limits, on both sides of each edge', () => {
  const url = (length: number) => `https://a.example/${'a'.repeat(length - 18)}`
  const long = 'a'.repeat(262_144)
  const command = '`command` must be 1 to 32768 bytes long.'
  const timeout = '`timeoutMs` must be a whole number from 1000 to 600000.'
  const size = 'The arguments must be at most 262144 bytes long.'
  for (const [name, args, answer] of [
    ['shell', { command: '' }, command],
    ['shell', { command: 'é'.repeat(16_384) }, 'ok'],
    ['shell', { command: `${'é'.repeat(16_384)}a` }, command],
    ['shell', { command: 1 }, '`command` must be text.'],
    ['shell', {}, '`command` must be text.'],
    ['shell', { command: 'a', timeoutMs: 999 }, timeout],
    ['shell', { command: 'a', timeoutMs: 1000 }, 'ok'],
    ['shell', { command: 'a', timeoutMs: 600_000 }, 'ok'],
    ['shell', { command: 'a', timeoutMs: 600_001 }, timeout],
    ['shell', { command: 'a', timeoutMs: 1000.5 }, timeout],
    ['shell', { command: 'a', timeoutMs: '1000' }, timeout],
    ['shell', { command: 'a', timeoutMs: null }, timeout],
    ['read_file', { path: 'a'.repeat(4096) }, 'ok'],
    ['read_file', { path: 'a'.repeat(4097) }, '`path` must be 1 to 4096 bytes long.'],
    ['read_file', { path: '' }, '`path` must be 1 to 4096 bytes long.'],
    ['read_file', { path: 'a', limit: 2001 }, '`limit` must be a whole number from 1 to 2000.'],
    ['write_file', { path: 'a', text: long }, 'ok'],
    ['write_file', { path: 'a', text: `${long}a` }, '`text` must be 0 to 262144 bytes long.'],
    ['edit_file', { path: 'a', old: '', new: '' }, '`old` must be 1 to 262144 bytes long.'],
    ['web_fetch', { url: url(4096) }, 'ok'],
    ['web_fetch', { url: url(4097) }, '`url` must be 1 to 4096 bytes long.'],
    ['web_fetch', { url: 'file:///a' }, '`url` must be a whole http or https address.'],
    ['web_fetch', { url: 'a.example' }, '`url` must be a whole http or https address.'],
    ['orch_start', { a: long.slice(8) }, 'ok'],
    ['orch_start', { a: long.slice(7) }, size],
    ['mcp_example_search', { a: long.slice(7) }, size],
  ] as const)
    expect([name, textOf(name, args)]).toEqual([name, answer])
})

test('what is not plain JSON is refused, for every tool, and never dropped', () => {
  const plain = 'The arguments must be plain JSON with whole characters.'
  const nul = 'The arguments must not hold a NUL character.'
  const unknown = 'The arguments hold a field that this tool does not have.'
  for (const args of [null, undefined, 'ls', 1, [], [{ command: 'ls' }]])
    for (const name of [...BUILT_IN, 'orch_start', 'mcp_example_search'])
      expect(textOf(name, args)).toBe('The arguments must be an object.')
  for (const name of ['shell', 'orch_start', 'mcp_example_search']) {
    expect(textOf(name, JSON.parse('{"command":"ls","__proto__":{"a":1}}'))).toBe(plain)
    expect(textOf(name, { command: '\ud800' })).toBe(plain)
    expect(textOf(name, { command: 'ls', a: undefined })).toBe(plain)
    expect(textOf(name, { command: 'l\0s' })).toBe(nul)
    expect(textOf(name, { command: 'ls', a: [{ 'b\0': 1 }] })).toBe(nul)
  }
  expect(textOf('orch_start', { a: '\\u0000' })).toBe('ok')
  expect(textOf('shell', { command: 'ls', cwd: '/' })).toBe(unknown)
})

test('an error never repeats what the model wrote', () => {
  const word = 'canary-value'
  fc.assert(
    fc.property(
      fc.constantFrom(...BUILT_IN, 'orch_start', 'mcp_example_search', word),
      fc.dictionary(
        fc.constantFrom('command', 'path', 'url', 'text', 'old', 'limit', word),
        fc.oneof(
          fc.constantFrom(word, `${word}\0`, `${word}\ud800`, word.repeat(3000), 5, null),
          fc.constant([word]),
        ),
        { noNullPrototype: true },
      ),
      (name, args) => {
        const checked = check(name, args)
        if (!checked.ok) expect(checked.text).not.toContain(word)
        // What passes always has a digest.
        else
          expect(
            callDigest(checked.call, { sandbox: 'docker', network: false, folder: '/a' }),
          ).toHaveLength(64)
      },
    ),
    { numRuns: 500 },
  )
})

test('the checked call is a copy', () => {
  const args = { list: [1] }
  const checked = check('orch_start', args)
  args.list.push(2)
  expect(checked).toMatchObject({ call: { args: { list: [1] } } })
})
