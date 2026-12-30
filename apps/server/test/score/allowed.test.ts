import { expect, test } from 'vitest'
import { allow, take, type Allowed } from '../../src/runtimes/score/tools/allowed.ts'
import type { CheckedCall, Place } from '../../src/runtimes/score/tools/types.ts'

const place = (): Place => ({ sandbox: 'docker', network: false, folder: '/work/example' })
const mcp = () => ({
  tool: 'mcp' as const,
  serverId: 'example',
  address: 'https://tools.example/mcp',
  name: 'search',
  toolDigest: 'b'.repeat(64),
  args: { query: 'one', nested: { list: [1, 2, { deep: 'x' }] } },
})
const facts = (call: CheckedCall = mcp()) => ({
  call,
  place: place(),
  digest: 'a'.repeat(64),
  requestId: 'run-1:1:1',
  runId: 'run-1',
  agentId: 'builder',
})

test('a permission gives its call once', () => {
  const allowed = allow(facts())
  expect(take(allowed)).toEqual(mcp())
  expect(() => take(allowed)).toThrow('no unused permission')
  // Two permissions for equal calls are two.
  const [one, two] = [allow(facts()), allow(facts())]
  take(one)
  expect(() => take(one)).toThrow()
  expect(take(two)).toEqual(mcp())
})

test('nothing that only looks like a permission is one', () => {
  const allowed = allow(facts())
  const copies: unknown[] = [
    facts(),
    { ...allowed },
    Object.freeze({ ...allowed }),
    JSON.parse(JSON.stringify(allowed)),
    structuredClone(allowed),
    Object.create(allowed),
    new Proxy(allowed, {}),
    allowed.call,
    null,
    undefined,
    'run-1:1:1',
  ]
  for (const copy of copies) expect(() => take(copy as Allowed)).toThrow('no unused permission')
  // None of these used it up.
  expect(take(allowed)).toEqual(mcp())
})

test('an object literal does not compile as a permission', () => {
  // @ts-expect-error the private symbol is missing
  const made: Allowed = facts()
  expect(() => take(made)).toThrow()
})

test('what runs is the copy: neither the caller nor a runner can change it', () => {
  const given = facts()
  const allowed = allow(given)
  const call = given.call as ReturnType<typeof mcp>
  call.name = 'delete'
  call.args.query = 'two'
  ;(call.args.nested.list[2] as { deep: string }).deep = 'y'
  given.place.network = true
  given.place.folder = '/'
  expect(allowed.place).toEqual(place())
  // A runner knows whose run it is without taking the request id apart.
  expect(allowed).toMatchObject({ runId: 'run-1', agentId: 'builder' })
  expect(() => Object.assign(allowed, { call })).toThrow(TypeError)
  expect(() => Object.assign(allowed.place, { network: true })).toThrow(TypeError)
  const taken = take(allowed) as ReturnType<typeof mcp>
  expect(taken).toEqual(mcp())
  expect(() => taken.args.nested.list.push(3)).toThrow(TypeError)
  expect(() => Object.assign(taken.args.nested.list[2]!, { deep: 'z' })).toThrow(TypeError)
})

test('a call that holds anything but plain data gets no permission', () => {
  for (const value of [new Map(), new Set(), new Date(0), Buffer.from('x'), () => 1, Symbol('x')])
    expect(() => allow(facts({ tool: 'own', name: 'example', args: { value } }))).toThrow()
  const circle: Record<string, unknown> = {}
  circle.self = circle
  const taken = take(allow(facts({ tool: 'own', name: 'example', args: circle })))
  expect(Object.isFrozen((taken as { args: object }).args)).toBe(true)
})

test('a call of an MCP tool names the tool the model was shown', () => {
  const { toolDigest, ...old } = mcp()
  // @ts-expect-error without the digest a changed tool would look like the one that was allowed
  const call: CheckedCall = old
  expect(call).not.toHaveProperty('toolDigest')
  expect(take(allow(facts()))).toHaveProperty('toolDigest', toolDigest)
})

test('a switch over the kind of tool needs no default', () => {
  // It compiles only while every kind has its case: with one missing, not every path returns a string.
  const kind = (call: CheckedCall): string => {
    switch (call.tool) {
      case 'shell':
      case 'read_file':
      case 'search_files':
      case 'write_file':
      case 'edit_file':
      case 'web_fetch':
      case 'web_search':
      case 'mcp':
      case 'own':
      case 'browser':
      case 'desktop':
        return call.tool
    }
  }
  expect(kind(mcp())).toBe('mcp')
})
