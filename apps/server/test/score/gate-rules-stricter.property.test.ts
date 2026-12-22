import fc from 'fast-check'
import { expect, test } from 'vitest'
import type { CommandCheck } from '../../src/domain/engine/command-check/types.ts'
import { decide, grantKey, type GateFacts } from '../../src/runtimes/score/tools/gate-rules.ts'
import { ALWAYS_ASK, UNREADABLE } from '../../src/runtimes/score/tools/grant-scope.ts'
import type { CheckedCall, Place } from '../../src/runtimes/score/tools/types.ts'

const KEYS = ['recursive delete', 'SQL DROP', ALWAYS_ASK[0]!, ALWAYS_ASK[2]!]
const place: fc.Arbitrary<Place> = fc.record({
  sandbox: fc.constantFrom('docker', 'local'),
  network: fc.boolean(),
  folder: fc.constantFrom('/work/a', '/work/b'),
})
const shell = (command: string): CheckedCall => ({ tool: 'shell', command, timeoutMs: 1000 })
const call = fc.constantFrom<CheckedCall[]>(
  // Three of seven: the shell has the most rows.
  shell('rm -r a'),
  shell('git push -f'),
  shell('ls'),
  { tool: 'web_fetch', url: 'https://example.com/' },
  { tool: 'read_file', path: 'a', offset: 1, limit: 1 },
  { tool: 'own', name: 'orch.start', args: {} },
  {
    tool: 'mcp',
    serverId: 's',
    address: 'https://a.example/',
    name: 'n',
    toolDigest: 'd',
    args: {},
  },
)
const match = fc.subarray(KEYS).map((keys): CommandCheck => ({ kind: 'match', keys, parts: [] }))
const command: fc.Arbitrary<CommandCheck | null> = fc.oneof(
  fc.constant(null),
  fc.constant<CommandCheck>({ kind: 'clear', parts: [] }),
  fc.constant<CommandCheck>({ kind: 'blocked', key: 'fork bomb' }),
  { weight: 4, arbitrary: match },
  fc.constant<CommandCheck>({ kind: 'match', keys: [UNREADABLE], parts: [], partial: true }),
)
const scene = fc
  .record({
    call,
    place,
    mode: fc.constantFrom('manual' as const, 'smart' as const, 'off' as const),
    never: fc.subarray(['rm *', 'git push*', 'nothing'], { maxLength: 1 }),
    goAhead: fc.subarray(KEYS),
    command,
    granted: fc.boolean(),
    mcp: fc.constantFrom('run' as const, 'ask' as const, 'off' as const, 'unknown' as const, null),
    own: fc.constantFrom('allowed' as const, 'not_allowed' as const, null),
    shown: fc.boolean(),
  })
  .map(({ call, place, granted, shown, goAhead, ...rest }) => {
    const keys = rest.command?.kind === 'match' ? rest.command.keys : []
    const named = call.tool !== 'shell' || place.sandbox === 'local' || keys.length > 0
    const facts: GateFacts = {
      ...rest,
      goAhead: new Set(goAhead),
      grants: new Set(granted && named ? [grantKey(call, place, keys)] : []),
      shown: shown ? { ok: true, text: 'x' } : { ok: false, why: 'hidden_text' },
    }
    return { call, place, facts }
  })

const without = (set: ReadonlySet<string>, item: string | undefined) =>
  new Set([...set].filter((key) => key !== item))
/** One setting made stricter. */
const STRICTER: Record<string, (facts: GateFacts) => GateFacts> = {
  never: (f) => ({ ...f, never: [...f.never, 'rm *'] }),
  goAheadFirst: (f) => ({ ...f, goAhead: without(f.goAhead, [...f.goAhead][0]) }),
  goAheadLast: (f) => ({ ...f, goAhead: without(f.goAhead, [...f.goAhead].at(-1)) }),
  grant: (f) => ({ ...f, grants: new Set() }),
  mode: (f) => ({ ...f, mode: 'manual' }),
  mcpAsk: (f) => ({ ...f, mcp: f.mcp === 'run' ? 'ask' : f.mcp }),
  mcpOff: (f) => ({ ...f, mcp: 'off' }),
  mcpUnknown: (f) => ({ ...f, mcp: 'unknown' }),
  own: (f) => ({ ...f, own: 'not_allowed' }),
  unchecked: (f) => ({ ...f, command: null }),
  blocked: (f) => ({ ...f, command: { kind: 'blocked', key: 'fork bomb' } }),
  hidden: (f) => ({ ...f, shown: { ok: false, why: 'too_long' } }),
}

test('a stricter setting never makes a call run that did not (R3-2a)', () => {
  let changed = 0
  fc.assert(
    fc.property(
      scene,
      fc.array(fc.constantFrom(...Object.keys(STRICTER)), { minLength: 1, maxLength: 3 }),
      ({ call, place, facts }, steps) => {
        const before = decide(call, place, facts)
        const stricter = steps.reduce((f, step) => STRICTER[step]!(f), facts)
        const after = decide(call, place, stricter)
        if (before.do !== after.do) changed += 1
        if (before.do !== 'run') expect(after.do).not.toBe('run')
        // A block stays one, unless the very check that found it is gone.
        if (before.do === 'block' && !steps.includes('unchecked')) expect(after.do).toBe('block')
      },
    ),
    { numRuns: 3000 },
  )
  expect(changed).toBeGreaterThan(300)
})
