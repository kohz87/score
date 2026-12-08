import fc from 'fast-check'
import { expect, test } from 'vitest'
import { StreamEventSchema, parseStreamFrame } from '../src/index.ts'
import * as f from './fixtures.ts'

const types = StreamEventSchema.options.map((option) => option.shape.type.value as string)

// Exhaustive over every stream event type.
test('stream event types are unique and named noun.verb (or a lone noun) in lower case', () => {
  expect(new Set(types).size).toBe(types.length)
  for (const type of types) expect(type).toMatch(/^[a-z]+(?:-[a-z]+)*(?:\.[a-z]+)*$/)
  // AGENTS.md says past tense. These six already break it (OPEN in docs/invariants/server-contract.md: the names are
  // the contract's, so renaming is the lead's call); listing them makes a seventh fail here.
  const pastTense =
    /\.(?:[a-z]+ed|created|upserted|saved|deleted|changed|updated|requested|recorded|progressed|completed|compacted)$/
  const exceptions = types.filter((type) => !pastTense.test(type))
  expect(exceptions.toSorted()).toEqual(
    [
      'log.line',
      'message.delta',
      'system.status',
      'task.activity',
      'typing',
      'watch.frame',
    ].toSorted(),
  )
})

test('no stream event type collides with a control frame type', () => {
  expect(types).not.toContain('stream.hello')
  expect(types).not.toContain('stream.reset')
})

// Property-tested: random seq and ts around a real fixture.
test('parse(serialise(event)) = event for any positive seq and any ISO timestamp', () => {
  fc.assert(
    fc.property(
      fc.integer({ min: 1, max: Number.MAX_SAFE_INTEGER }),
      fc.date({ min: new Date('1970-01-02'), max: new Date('2999-01-01'), noInvalidDate: true }),
      (seq, date) => {
        const event = { ...f.event, seq, ts: date.toISOString() }
        const wire = JSON.stringify(event)
        expect(StreamEventSchema.parse(JSON.parse(wire))).toEqual(event)
        expect(parseStreamFrame(wire)).toEqual({ kind: 'event', event })
      },
    ),
    { numRuns: 100 },
  )
})

test('a sequence number is accepted exactly when it is a positive safe integer', () => {
  fc.assert(
    fc.property(
      fc.oneof(fc.integer(), fc.double({ noNaN: false }), fc.constant(Number.MAX_SAFE_INTEGER + 1)),
      (seq) => {
        const accepted = StreamEventSchema.safeParse({ ...f.event, seq }).success
        expect(accepted).toBe(Number.isSafeInteger(seq) && seq > 0)
      },
    ),
    { numRuns: 200 },
  )
})

test('a frame of an unknown type is reported as unknown, never thrown, whatever its payload', () => {
  const unknownType = fc
    .string({ minLength: 1, maxLength: 20 })
    .filter((type) => !types.includes(type) && type !== 'stream.hello' && type !== 'stream.reset')
  fc.assert(
    fc.property(unknownType, fc.jsonValue(), (type, data) => {
      expect(parseStreamFrame({ type, data })).toEqual({ kind: 'unknown', type })
    }),
    { numRuns: 100 },
  )
})
