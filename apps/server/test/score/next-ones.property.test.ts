import fc from 'fast-check'
import { expect, test } from 'vitest'
import { canonicalJson } from '../../src/runtimes/score/tools/digest.ts'
import { mayCoverNext, shapeOf } from '../../src/runtimes/score/actions/next-ones.ts'

// "The next ones like it" is only for what reads, drafts or moves to the trash (decision 228).

const call = (name: string, args: Record<string, unknown> = { threadId: 'x1' }) => ({
  ...{ tool: 'mcp' as const, serverId: 'gmail', address: 'https://m.example/mcp', name },
  ...{ toolDigest: 'c'.repeat(64), args },
})

test.each(['trash_thread', 'trashMessage', 'move_to_trash', 'search_threads', 'create_draft'])(
  '%s may',
  (name) => expect(mayCoverNext(call(name), null)).toBe(true),
)
// prettier-ignore
const NEVER = [
  'send_message', 'replyToThread', 'forward-mail', 'share_file', 'pay_invoice', 'delete_thread', 'delete_permanently', 'empty_trash',
  'delete_from_trash', 'trash_and_send', 'trash_forever', 'purge_trash', 'publish_page', 'invite_guest', 'frobnicate', 'buy_ticket',
]
test.each(NEVER)('%s never may', (name) => {
  expect(mayCoverNext(call(name), null)).toBe(false)
  expect(mayCoverNext(call(name), true)).toBe(false)
})
test('no word added to a name that sends, shares, pays or deletes for good makes it harmless', () => {
  const verb = fc.constantFrom('send', 'share', 'pay', 'buy', 'publish', 'forward', 'purge')
  const other = fc.constantFrom('trash', 'thread', 'draft', 'get', 'list', 'safe', 'quick')
  fc.assert(
    fc.property(
      fc.array(other, { maxLength: 3 }),
      verb,
      fc.array(other, { maxLength: 3 }),
      (a, v, b) => {
        expect(mayCoverNext(call([...a, v, ...b].join('_')), true)).toBe(false)
      },
    ),
  )
})
test('an argument that says “for good” takes it away', () => {
  expect(mayCoverNext(call('trash_thread', { threadId: 'x1', permanently: true }), null)).toBe(
    false,
  )
  expect(mayCoverNext(call('trash_thread', { threadId: 'x1', skipTrash: true }), null)).toBe(false)
})
test('the shape holds no text, and which argument names the thing', () => {
  expect(shapeOf({ threadId: 'a1' })).toBe(shapeOf({ threadId: 'b1' }))
  expect(shapeOf({ threadId: 'a1' })).not.toBe(shapeOf({ messageId: 'a1' }))
  expect(shapeOf({ ids: ['a1'] })).not.toBe(shapeOf({ ids: ['a1', 'b1'] }))
  expect(shapeOf({ threadId: 'a1', body: 'secret words' })).toMatch(/^[0-9a-f]{64}$/)
})
test('a value that says what is done stays as it was allowed; only the one thing may be another', () => {
  const value = fc.oneof(fc.string(), fc.boolean(), fc.integer(), fc.constantFrom('list', 'delete'))
  const key = fc.constantFrom('action', 'mode', 'to', 'body', 'label_id', 'parentId', 'dryRun')
  const args = fc.dictionary(key, value, { noNullPrototype: true })
  const id = fc.stringMatching(/^[a-z0-9]{3,12}7$/)
  fc.assert(
    fc.property(args, args, id, id, (a, b, x, y) => {
      const same = canonicalJson(a) === canonicalJson(b)
      expect(shapeOf({ ...a, threadId: x }) === shapeOf({ ...b, threadId: y })).toBe(same)
    }),
    { numRuns: 1000 },
  )
})
test('without one thing for certain there are no next ones', () => {
  for (const args of [
    {},
    { q: 'a' },
    { threadId: 'all' },
    { threadId: '*' },
    { threadId: 'a1', messageId: 'b1' },
    { ids: ['a1', 'b1'] },
    { threadId: 7 },
  ])
    expect(mayCoverNext(call('trash_thread', args), null)).toBe(false)
})
