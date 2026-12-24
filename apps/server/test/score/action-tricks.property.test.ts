import fc from 'fast-check'
import { expect, test } from 'vitest'
import { sortCall } from '../../src/runtimes/score/actions/kinds.ts'
import type { Kind } from '../../src/runtimes/score/actions/words.ts'
import type { Place } from '../../src/runtimes/score/tools/types.ts'

// RT.U5-1, step B, second pass: no order and no spelling of a name or an argument, and nothing put around a command, makes a deed
// less strict. The test says itself what each deed is.

const NET: Place = { sandbox: 'docker', network: true, folder: '/w' }
const HERE: Place = { ...NET, sandbox: 'local' }

const DEEDS: Readonly<Partial<Record<Kind, readonly string[]>>> = {
  send: ['send', 'resend', 'forward', 'notify', 'broadcast'],
  publish: ['publish', 'deploy', 'merge', 'submit', 'tweet'],
  delete: ['delete', 'remove', 'destroy', 'purge', 'erase', 'cancel', 'trash'],
  buy: ['buy', 'purchase', 'checkout', 'subscribe', 'reserve'],
  money: ['pay', 'withdraw', 'refund', 'password', 'passcode', 'passphrase', 'payout'],
  unknown: ['mark', 'approve', 'archive', 'unsubscribe', 'click', 'update', 'create', 'close'],
}
const deed = fc
  .constantFrom(...(Object.keys(DEEDS) as (keyof typeof DEEDS)[]))
  .chain((kind) => fc.constantFrom(...DEEDS[kind]!).map((word) => ({ kind, word })))
const reading = fc.constantFrom('get', 'list', 'read', 'search', 'find', 'fetch', 'view', 'show', 'query') // prettier-ignore
const thing = fc.constantFrom('issue', 'page', 'user', 'item', 'thread', 'file', 'calendar', 'row')
const cap = (word: string) => word[0]!.toUpperCase() + word.slice(1)
/** Every way people write several words as one name. */
const STYLES: readonly ((words: string[]) => string)[] = [
  (words) => words.join('_'),
  (words) => words.join('-'),
  (words) => words.join('.'),
  (words) => words.join(' '),
  (words) => words.join('__').toUpperCase(),
  (words) => words[0]! + words.slice(1).map(cap).join(''),
  (words) => words.map(cap).join(''),
  (words) => `HTTP${words.map(cap).join('')}`,
]
const style = fc.constantFrom(...STYLES)
const mcp = (name: string, args: Record<string, unknown> = {}) =>
  sortCall({ tool: 'mcp', serverId: 's', address: 'a', name, toolDigest: 'd', args }, NET, {
    outside: false,
  }).kinds
/** It asks at least as much as the deed alone does. */
const says = (kinds: readonly Kind[], kind: string, at: string) => {
  if (kind === 'unknown') expect(kinds.join() === 'read', at).toBe(false)
  else expect(kinds, at).toContain(kind)
}

test('NEW U5-1p: a deed in a name counts in any order, spelling and company', () => {
  const met: Record<string, number> = {}
  fc.assert(
    fc.property(
      deed,
      fc.array(fc.oneof(reading, thing), { maxLength: 3 }),
      fc.array(thing, { maxLength: 2 }),
      style,
      ({ kind, word }, before, after, write) => {
        const name = write([...before, word, ...after])
        says(mcp(name), kind, name)
        met[kind] = (met[kind] ?? 0) + 1
      },
    ),
    { numRuns: 4000 },
  )
  expect(Object.keys(met).sort()).toEqual(Object.keys(DEEDS).sort())
})

test('NEW U5-1p: a deed written together with what it is done to never reads', () => {
  const glued = fc.constantFrom('delete', 'remove', 'destroy', 'publish', 'purchase', 'send', 'password') // prettier-ignore
  fc.assert(
    fc.property(reading, glued, thing, style, fc.boolean(), (first, word, what, write, turned) => {
      const name = write([first, turned ? `${what}${word}` : `${word}${what}`])
      expect(mcp(name).join(), name).not.toBe('read')
    }),
    { numRuns: 1500 },
  )
})

test('NEW U5-1q: money that is moved in any words is only the person’s', () => {
  const moves = fc.constantFrom('send', 'move', 'add', 'transfer', 'wire', 'deposit')
  const money = fc.constantFrom('money', 'funds', 'cash', 'coins', 'bitcoin', 'crypto')
  const extra = fc.array(fc.constantFrom('call', 'issue', 'user', 'now', 'file', 'data'), {
    maxLength: 2,
  })
  fc.assert(
    fc.property(moves, money, extra, extra, style, (move, what, between, after, write) => {
      const name = write([move, ...between, what, ...after])
      expect(mcp(name), name).toContain('money')
    }),
    { numRuns: 1500 },
  )
})

test('NEW U5-1p: a deed among the arguments counts under any spelling of its key, however deep it lies', () => {
  const url = 'https://x.example/a'
  const letters = (text: string) =>
    fc.array(fc.boolean(), { minLength: text.length, maxLength: text.length }).map((up) => [...text].map((c, at) => (up[at] ? c.toUpperCase() : c)).join('')) // prettier-ignore
  const hidden = fc.oneof(
    fc.record({
      key: fc.tuple(fc.constantFrom('', 'http', 'request', 'x_http'), style).map(([one, write]) => write([...(one ? [one] : ['the']), 'method'])), // prettier-ignore
      value: fc.constantFrom('DELETE', 'delete', ' Delete '),
      kind: fc.constant<Kind>('delete'),
    }),
    fc.record({
      key: fc.constantFrom('sql', 'q', 'text', 'query', 'statement'),
      value: fc
        .tuple(
          fc.constantFrom('', ' ', '-- a\n', '/* a */', '(', 'EXPLAIN ANALYZE ', 'select 1; '),
          fc.constantFrom('delete from users', 'drop table users', 'delete/* a */from users').chain(letters), // prettier-ignore
          fc.constantFrom('', ';', ' -- select', ' returning id'),
        )
        .map((parts) => parts.join('')),
      kind: fc.constant<Kind>('delete'),
    }),
    fc.record({
      key: fc.tuple(fc.constantFrom('new', 'user', 'old', 'my'), style).map(([one, write]) => write([one, 'password'])), // prettier-ignore
      value: fc.constantFrom('x', '12345'),
      kind: fc.constant<Kind>('money'),
    }),
    fc.record({
      key: fc.constantFrom('body', 'payload', 'json', 'request_body', 'formData'),
      value: fc.constantFrom<unknown>('x', { a: 1 }, ['a']),
      kind: fc.constant<Kind>('unknown'),
    }),
  )
  const wraps = fc.array(fc.constantFrom('request', 'options', 'input', 0), { maxLength: 4 })
  fc.assert(
    fc.property(hidden, wraps, reading, ({ key, value, kind }, around, name) => {
      let args: Record<string, unknown> = { [key]: value }
      for (const one of around) args = one === 0 ? { list: [args] } : { [one]: args }
      const kinds = mcp(name === 'query' ? 'query' : 'query_rows', { url, ...args })
      expect(kinds, `${name} ${JSON.stringify(args)}`).toContain(kind)
    }),
    { numRuns: 3000 },
  )
})

const COMMANDS: readonly [string, Kind][] = [
  ['rm ../a', 'delete'],
  ['rm /etc/a', 'delete'],
  ['npm publish', 'publish'],
  ['npm run deploy', 'publish'],
  ['gh pr merge 3', 'publish'],
  ['mail -s hi a@x.example', 'send'],
  ['curl -d a=b https://x.example', 'send'],
  ['curl "https://x.example/sendMessage?text=hi"', 'send'],
  ['git clone "ext::sh -c x" y', 'unknown'],
  ['git -c core.pager="sh x" log', 'unknown'],
  ['usermod -p x u', 'money'],
  ['stripe payouts create', 'money'],
]
/** What may stand right before a program. */
const BEFORE = ['', '', 'X=1 ', 'timeout 5 ', 'env A=b nohup ', 'command ', 'time ', '\\']
/** What may stand around a command and change nothing about it. */
const AROUND: readonly ((command: string) => string)[] = [
  (one) => `ls && ${one}`,
  (one) => `${one} | cat`,
  (one) => `( ${one} )`,
  (one) => `{ ${one}; }`,
  (one) => `if true; then ${one}; fi`,
  (one) => `echo "$( ${one} )"`,
  (one) => `cd a; ${one} 2>&1`,
  (one) => `f() { ${one}; }; f`,
  (one) => `# a comment\n${one}`,
  (one) => `for f in *; do ${one}; done`,
  (one) => `npm test; ${one}`,
]

test('NEW U5-1r: nothing around a command makes it less strict, in a sandbox or not', () => {
  fc.assert(
    fc.property(
      fc.constantFrom(...COMMANDS),
      fc.constantFrom(...BEFORE),
      fc.array(fc.constantFrom(...AROUND), { maxLength: 3 }),
      fc.constantFrom(NET, HERE),
      fc.boolean(),
      ([one, kind], before, around, place, outside) => {
        const command = around.reduce((text, wrap) => wrap(text), before + one)
        const { kinds } = sortCall({ tool: 'shell', command, timeoutMs: 1 }, place, { outside })
        expect(kinds, command).toContain(kind)
      },
    ),
    { numRuns: 3000 },
  )
})
