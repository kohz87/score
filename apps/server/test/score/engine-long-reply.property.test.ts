import fc from 'fast-check'
import { expect, test } from 'vitest'
import { redact } from '../../src/redact.ts'
import type { FakeStep } from '../../src/runtimes/score/fake-provider.ts'
import {
  chatTexts,
  closeAll,
  copyOf,
  ended,
  engineOn,
  engineSuite,
  entriesOf,
  turnFor,
  USAGE,
} from './engine-helpers.ts'

engineSuite()

// Text the chat holds back for longer than it can keep it: a key block that never ends, and a text without a blank. What
// comes after it is shown only at the end of the reply, and must be there whole.

const part = fc.oneof(
  { weight: 4, arbitrary: fc.integer({ min: 1, max: 1500 }).map((n) => 'some words. '.repeat(n)) },
  { weight: 2, arbitrary: fc.constant(`\n${'{"a":[1,2]},'.repeat(800)}\n`) },
  { weight: 1, arbitrary: fc.constant('\n-----BEGIN with nothing after it\n') },
)

test('a finished reply is in the chat to its last word, however long it is and whatever it holds', async () => {
  let long = 0
  await fc.assert(
    fc.asyncProperty(fc.array(part, { minLength: 1, maxLength: 5 }), async (parts) => {
      const reply = `Look: ${parts.join('')} The end.`
      const made = copyOf()
      const steps = (reply.match(/[^]{1,3000}/g) ?? []).map((text): FakeStep => ({
        event: { kind: 'text', text },
      }))
      const { engine, errors } = engineOn(made, {
        scripts: () => [
          ...steps,
          { event: { kind: 'finish', reason: 'stop', calls: [], usage: USAGE, state: null } },
        ],
      })
      const { runId } = await engine.startRun(turnFor(made.db))
      expect(await ended(made.db, runId)).toMatchObject({ status: 'completed' })
      const shown = chatTexts(made.db, runId).join('')
      expect(shown.length).toBe(redact(reply).length)
      expect(shown === redact(reply)).toBe(true)
      expect(entriesOf(made.db, runId).at(-1)![1] === reply).toBe(true)
      if (reply.length > 8192) long++
      expect(errors).toEqual([])
      await closeAll()
    }),
    { numRuns: 25 },
  )
  expect(long).toBeGreaterThan(0)
})

test('what the chat shows at the end is redacted as a whole, a key block without its end included', async () => {
  const made = copyOf()
  const key = `-----BEGIN PRIVATE KEY-----\n${'c2VjcmV0IGtleSBib2R5\n'.repeat(600)}`
  const { engine } = engineOn(made, {
    scripts: () => [
      ...['Here it is.\n', key, 'and more'].map((text): FakeStep => ({
        event: { kind: 'text', text },
      })),
      { event: { kind: 'finish', reason: 'stop', calls: [], usage: USAGE, state: null } },
    ],
  })
  const { runId } = await engine.startRun(turnFor(made.db))
  await ended(made.db, runId)
  expect(chatTexts(made.db, runId).join('')).toBe('Here it is.\n[redacted]')
})
