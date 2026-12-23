import { isDeepStrictEqual } from 'node:util'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import { callDigest, canonicalJson } from '../../src/runtimes/score/tools/digest.ts'
import { grantKey } from '../../src/runtimes/score/tools/gate-rules.ts'
import { ALWAYS_ASK, UNREADABLE } from '../../src/runtimes/score/tools/grant-scope.ts'
import { hostKeyOf } from '../../src/runtimes/score/tools/host-key.ts'
import type { CheckedCall, Place } from '../../src/runtimes/score/tools/types.ts'

// Few names and values, so that two random calls are often nearly the same.
const word = fc.constantFrom('a', 'b', 'A', '1', 'a b', 'é', 'e\u0301', '"', '\\', 'toString')
const leaf = fc.oneof(word, fc.constantFrom(0, -0, 1, 1.5, 1e21, true, false, null))
const { value } = fc.letrec<{ value: unknown }>((tie) => ({
  value: fc.oneof(
    { maxDepth: 4 },
    leaf,
    fc.array(tie('value'), { maxLength: 3 }),
    fc.dictionary(word, tie('value'), { maxKeys: 3, noNullPrototype: true }),
  ),
}))
const args = fc.dictionary(word, value, { maxKeys: 4, noNullPrototype: true })
// `fc.record` also makes objects without a prototype, which no parsed JSON has.
const place = fc
  .record({
    sandbox: fc.constantFrom('docker', 'local', 'desk', 'shared-desk'),
    network: fc.boolean(),
    folder: fc.constantFrom('/work/a', '/work/b'),
  })
  .map((made): Place => ({ ...made }))
const call = fc
  .oneof(
    fc.record({
      tool: fc.constant('shell' as const),
      command: word,
      timeoutMs: fc.constantFrom(1000, 2000),
    }),
    fc.record({ tool: fc.constant('write_file' as const), path: word, text: word }),
    fc.record({
      tool: fc.constant('web_fetch' as const),
      url: fc.constantFrom('https://a.example/1', 'https://a.example/2', 'http://a.example/1'),
    }),
    fc.record({
      tool: fc.constant('mcp' as const),
      serverId: word,
      address: fc.constantFrom('https://a.example/', 'https://a.example/b', 'https://b.example/'),
      name: word,
      toolDigest: fc.constantFrom('a'.repeat(64), 'b'.repeat(64)),
      args,
    }),
    fc.record({ tool: fc.constant('own' as const), name: word, args }),
    fc.record({
      tool: fc.constant('browser' as const),
      desk: fc.constantFrom('own', 'shared'),
      site: fc.constantFrom('https://a.example:443', 'https://b.example:443'),
      action: fc
        .record({ do: fc.constant('click' as const), ref: word, target: word })
        .map((made) => ({ ...made })),
    }),
  )
  .map((made): CheckedCall => ({ ...made }))

/** The same data with every object's keys the other way round. */
function turned<T>(value: T): T
function turned(value: unknown): unknown {
  if (Array.isArray(value)) return value.map((item: unknown) => turned(item))
  if (typeof value !== 'object' || value === null) return value
  const fields = Object.entries(value).map(([key, item]) => [key, turned(item as unknown)])
  return Object.fromEntries(fields.reverse())
}

test('canonicalJson loses nothing: reading it gives the same data (R3-2b)', () => {
  fc.assert(
    fc.property(value, (data) => {
      const text = canonicalJson(data)
      expect(isDeepStrictEqual(JSON.parse(text), data)).toBe(true)
      expect(canonicalJson(turned(data))).toBe(text)
    }),
    { numRuns: 1000 },
  )
})

test('two digests are equal exactly when call and place are', () => {
  fc.assert(
    fc.property(call, place, call, place, fc.nat(9), (a, at, b, there, pick) => {
      expect(callDigest(turned(a), turned(at))).toBe(callDigest(a, at))
      // Mostly the same call with one field of the other one.
      const fields = Object.entries(b)
      const [field, taken] = fields[pick % fields.length]!
      const near = a.tool === b.tool && pick < 8
      const other = near ? ({ ...a, [field]: taken } as CheckedCall) : b
      const equal = isDeepStrictEqual(a, other) && isDeepStrictEqual(at, there)
      expect(callDigest(a, at) === callDigest(other, there)).toBe(equal)
    }),
    { numRuns: 2000 },
  )
  const own = (item: unknown): CheckedCall => ({ tool: 'own', name: 'x', args: { item } })
  const here: Place = { sandbox: 'docker', network: false, folder: '/work/a' }
  expect(callDigest(own('1'), here)).not.toBe(callDigest(own(1), here))
  expect(callDigest(own(null), here)).not.toBe(callDigest(own('null'), here))
  expect(callDigest(own('x'), here)).toMatch(/^[0-9a-f]{64}$/)
})

test('one changed character, and one changed field of the place, change the digest', () => {
  const at: Place = { sandbox: 'docker', network: false, folder: '/work/a' }
  const command = fc.string({ unit: 'binary', minLength: 1, maxLength: 30 })
  fc.assert(
    fc.property(command, fc.nat(), fc.string({ unit: 'binary', minLength: 1 }), (text, i, char) => {
      const chars = [...text]
      const spot = i % chars.length
      fc.pre(chars[spot] !== char)
      const changed = chars.with(spot, char).join('')
      const run = (command: string): CheckedCall => ({ tool: 'shell', command, timeoutMs: 1000 })
      expect(callDigest(run(changed), at)).not.toBe(callDigest(run(text), at))
      for (const change of [
        { sandbox: 'local' as const },
        { network: true },
        { folder: `${at.folder}b` },
      ])
        expect(callDigest(run(text), { ...at, ...change })).not.toBe(callDigest(run(text), at))
    }),
    { numRuns: 300 },
  )
})

test('what cannot be written exactly has no digest', () => {
  const circle: unknown[] = []
  circle.push(circle)
  const extra = Object.assign([1], { more: 2 })
  const hidden = Object.defineProperty({}, 'a', { value: 1, enumerable: false })
  const computed = Object.defineProperty({}, 'a', { get: () => 1, enumerable: true })
  for (const bad of [
    undefined,
    NaN,
    Infinity,
    1n,
    Symbol('a'),
    () => 1,
    new Date(0),
    new Map(),
    Buffer.from('a'),
    Object.create(null),
    Object.create({ a: 1 }),
    '\ud800',
    'a\udc00b',
    { '\ud800': 1 },
    { a: undefined },
    [undefined],
    new Array(2),
    extra,
    hidden,
    computed,
    { [Symbol('a')]: 1 },
    { toJSON: () => 1 },
    JSON.parse('{"__proto__":1}'),
    circle,
  ] as unknown[]) {
    expect(() => canonicalJson(bad)).toThrow(TypeError)
    expect(() => canonicalJson({ a: [bad] })).toThrow(TypeError)
  }
  const run: CheckedCall = { tool: 'shell', command: 'ls', timeoutMs: 1000 }
  expect(() => callDigest(run, { sandbox: 'docker', network: false } as Place)).toThrow(TypeError)
})

/** Where the agent's other tools run. */
const HOME = 'docker'
/** What a grant is for, said here once more by hand. */
function meaning(call: CheckedCall, at: Place, keys: string[]): unknown {
  if (call.tool === 'web_fetch') return { at, host: hostKeyOf(call.url) }
  if (call.tool === 'mcp') return { at, tool: { ...call, args: null } }
  if (call.tool === 'browser') {
    const { action, desk, site } = call
    // Clicks, typing and keys on a site are one kind. An own page is allowed as text and in the browser together.
    if (['click', 'type', 'key'].includes(action.do)) return { at, act: { desk, site } }
    if (action.do === 'open')
      return desk === 'shared' ? { at, shared: site } : { at: { ...at, sandbox: HOME }, host: site }
  }
  // A warning that says too little covers the one command only.
  const vague = keys.some((key) => [UNREADABLE, ...ALWAYS_ASK].includes(key))
  if (call.tool === 'shell' && at.sandbox === 'docker' && !vague)
    return { at, keys: [...new Set(keys)].sort() }
  return { at, call }
}

test('two grant keys are equal exactly when they allow the same', () => {
  const names = fc.constantFrom('one', 'two', 'three', UNREADABLE, ALWAYS_ASK[2]!)
  const keys = fc.array(names, { minLength: 1, maxLength: 4 })
  const subject = fc.record({ call, at: place, keys })
  let equals = 0
  fc.assert(
    fc.property(subject, subject, fc.boolean(), (a, b, near) => {
      const other = near ? { ...b, call: a.call, at: a.at } : b
      const equal = isDeepStrictEqual(
        meaning(a.call, a.at, a.keys),
        meaning(other.call, other.at, other.keys),
      )
      if (equal) equals += 1
      const [one, two] = [a, other].map((each) => grantKey(each.call, each.at, each.keys, HOME))
      expect(one === two).toBe(equal)
    }),
    { numRuns: 2000 },
  )
  expect(equals).toBeGreaterThan(100)
})

test('a redefined tool, another address or another place voids a grant', () => {
  const here: Place = { sandbox: 'docker', network: false, folder: '/work/a' }
  const tool: CheckedCall = {
    tool: 'mcp',
    serverId: 's',
    address: 'https://a.example/a',
    name: 'n',
    toolDigest: 'a',
    args: {},
  }
  const key = grantKey(tool, here, [])
  expect(grantKey({ ...tool, args: { a: 1 } }, here, [])).toBe(key)
  for (const change of [
    { toolDigest: 'b' },
    { address: 'https://b.example/a' },
    { address: 'https://a.example/b' },
    { name: 'm' },
  ])
    expect(grantKey({ ...tool, ...change }, here, [])).not.toBe(key)
  for (const change of [{ network: true }, { folder: '/work/b' }, { sandbox: 'local' as const }])
    expect(grantKey(tool, { ...here, ...change }, [])).not.toBe(key)
  expect(() => grantKey({ tool: 'shell', command: 'x', timeoutMs: 1 }, here, [])).toThrow()
  expect(() => grantKey({ tool: 'web_fetch', url: 'x' }, here, [])).toThrow()
})
