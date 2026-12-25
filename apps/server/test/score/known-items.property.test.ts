import fc from 'fast-check'
import { expect, test } from 'vitest'
import { argumentsOf, createKnownItems } from '../../src/runtimes/score/tools/known-items.ts'

// What a card shows of a call before anybody opens it (RT.R3-31): names instead of an id, and never less than all the rest.

const RUN = { runId: 'r', serverId: 's' }
const mail = (n: number, over: object = {}) => ({
  ...{ id: `19b4c0de0000000${n}`, subject: `Mail ${n}`, from: `Shop ${n} <a@b.example>` },
  ...{ date: '2026-12-23', ...over },
})
function knowing(...mails: object[]) {
  const items = createKnownItems()
  items.read(RUN, { content: [{ type: 'text', text: JSON.stringify({ threads: mails }) }] })
  return items
}

test('a known mail is told in three parts; whom it goes to and what it says stay beside it', () => {
  const words = knowing(mail(1)).wordsOf(RUN, {
    ...{
      threadId: mail(1).id,
      to: 'boss@bank.example',
      body: 'I quit.\nToday.',
      cc: ['x@y.example'],
    },
  })
  expect(words).toEqual({
    names: [{ what: 'Mail 1', who: 'Shop 1 <a@b.example>', when: '2026-12-23' }],
    args: [
      { name: 'to', value: 'boss@bank.example' },
      { name: 'body', value: 'I quit.\nToday.' },
      { name: 'cc', value: '["x@y.example"]' },
    ],
  })
})

test('whatever the arguments are, only the one that names known things is left out', () => {
  const items = knowing(mail(1), mail(2))
  const plain = fc.string({ maxLength: 20 }).filter((name) => name !== '__proto__')
  const args = fc.dictionary(plain, fc.jsonValue({ maxDepth: 2 }), { noNullPrototype: true })
  const thing = fc.constantFrom<unknown>(
    ...[mail(1).id, [mail(1).id, mail(2).id], mail(3).id, [mail(1).id, mail(3).id], 'all', 7],
  )
  fc.assert(
    fc.property(args, thing, (rest, threadId) => {
      const all = { ...rest, threadId }
      const { names, args: shown } = items.wordsOf(RUN, all)
      const whole = argumentsOf(all)
      const known = shown.length < whole.length
      expect(shown).toEqual(known ? argumentsOf(all, 'threadId') : whole)
      // As many names as things, or none.
      const count = Array.isArray(threadId) ? threadId.length : 1
      expect(names.length).toBe(known ? count : 0)
    }),
    { numRuns: 1000 },
  )
})

test('a key goes, also by the name it stands under; unseen signs are written out', () => {
  const key = `sk-${'aB3dE5gH7jK9mN1p'.repeat(3)}`
  const [password, note] = argumentsOf({ password: 'hunter22', note: `a\u202eb ${key}` })
  expect(password!.value).toBe('[redacted]')
  expect(note!.value).toBe('a\\u{202e}b [redacted]')
  const [name] = knowing(mail(1, { subject: `x ${key} y` })).wordsOf(RUN, { id: mail(1).id }).names
  expect(name!.what).toBe('x [redacted] y')
})

test('two answers that call it differently: neither counts, and the id stands there', () => {
  const items = knowing(mail(1))
  items.read(RUN, { structuredContent: mail(1, { subject: 'Another' }) })
  expect(items.wordsOf(RUN, { threadId: mail(1).id })).toEqual({
    names: [],
    args: [{ name: 'threadId', value: mail(1).id }],
  })
})
