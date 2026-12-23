import { AppFileSchema, type Message } from '@score/contract'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import { appFileOf, messageOf, newestOf, type OpenFile } from './save-source.ts'

const word = fc.string({ minLength: 1, maxLength: 40 })
const file: fc.Arbitrary<{ file: OpenFile; message: string }> = fc
  .tuple(word, word, fc.constantFrom('workspace' as const, 'document' as const))
  .map(([message, name, kind]) => ({
    message,
    file: {
      id: `draft:${message}:${name}`,
      agentId: 'designer',
      target: kind === 'workspace' ? { kind, path: name } : { kind, mediaId: name },
    },
  }))

test('the message is the one that handed the file over, colons in a path or not', () => {
  fc.assert(
    fc.property(file, ({ file, message }) => {
      expect(messageOf(file)).toBe(message)
      expect(AppFileSchema.safeParse(appFileOf(file)).success).toBe(true)
    }),
    { numRuns: 200 },
  )
  const target = { kind: 'workspace', path: 'a.html' } as const
  expect(messageOf({ id: 'file:designer/a.html', agentId: 'designer', target })).toBeNull()
  expect(appFileOf({ id: 'x', agentId: null, target })).toBeNull()
  expect(
    messageOf({
      id: 'typed:m/2',
      agentId: null,
      target: { kind: 'typed', messageId: 'm', block: 2 },
    }),
  ).toBe('m')
})

test('of a file opened by name: the agent’s newest finished message, else the person’s, never another agent’s', () => {
  const messages = fc.uniqueArray(
    fc.record({
      id: fc.uuid(),
      author: fc.constantFrom(
        { kind: 'you' as const },
        { kind: 'agent' as const, agentId: 'designer' },
        { kind: 'agent' as const, agentId: 'builder' },
      ),
      createdAt: fc.integer({ min: 0, max: 1e6 }).map((n) => new Date(n).toISOString()),
      streaming: fc.boolean(),
    }),
    { selector: (one) => one.id, maxLength: 12 },
  )
  fc.assert(
    fc.property(messages, (all) => {
      const found = all.find((one) => one.id === newestOf(all as Message[], 'designer'))
      const done = all.filter((one) => !one.streaming)
      const theirs = done.filter((one) => 'agentId' in one.author && one.author.agentId === 'designer') // prettier-ignore
      const pool = theirs.length ? theirs : done.filter((one) => one.author.kind === 'you')
      if (pool.length === 0) return void expect(found).toBeUndefined()
      expect(pool).toContain(found)
      for (const one of pool) expect(found!.createdAt >= one.createdAt).toBe(true)
    }),
    { numRuns: 200 },
  )
})
