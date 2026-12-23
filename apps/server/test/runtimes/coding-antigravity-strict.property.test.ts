import fc from 'fast-check'
import { expect, test } from 'vitest'
import '../helpers/fast-check-seed.ts'
import { createAntigravityParser } from '../../src/runtimes/coding/antigravity.ts'
import { fixtureLines } from './coding-fixtures.ts'
import { verdictOf } from './coding-drivers-helpers.ts'

// RT.CC-2: a turn counts as a success only when every record of it is one Score knows, of one conversation, with the result
// last. Whatever is put in anywhere takes that away, whatever the program says at the end.

const lines = fixtureLines('antigravity-basic').filter((line) => line.includes('"event"'))
const read = (records: string[]) => {
  const parser = createAntigravityParser('/work')
  const verdict = verdictOf(records.flatMap((line) => parser.parse(line)))
  const lost = parser.lossReason?.() ?? null
  return { lost, counts: lost === null && verdict?.eligible === true }
}
const CONVERSATION = 'aaaaaaaa-3333-4333-8333-000000000003'
const step = (over: object) =>
  JSON.stringify({
    event: 'step_update',
    step_update: {
      ...{ conversation_id: CONVERSATION, step_index: 9, state: 'ACTIVE' },
      ...{ step_type: 'agent_response', text_delta: 'x', ...over },
    },
  })
const word = fc.oneof(fc.string({ maxLength: 60 }), fc.stringMatching(/^[a-z_]{1,20}$/))
const not = (known: string[]) => word.filter((name) => !known.includes(name))
const strange = fc.oneof(
  not(['init', 'step_update', 'result']).map((event) => JSON.stringify({ event })),
  not(['user_input', 'agent_response', 'tool']).map((step_type) => step({ step_type })),
  not(['ACTIVE', 'DONE', 'ERROR', 'FAILED', 'CANCELLED', 'CANCELED']).map((state) =>
    step({ state }),
  ),
  not([CONVERSATION]).map((conversation_id) => step({ conversation_id })),
  not([CONVERSATION])
    .filter((id) => id !== '')
    .map((conversation_id) => JSON.stringify({ event: 'init', conversation_id })),
  fc.constantFrom('{', '[]', 'null', '{"event":7}', '{"event":"result"}', step({ step_index: -1 })),
)

test('the turn as it is counts', () => expect(read(lines)).toEqual({ lost: null, counts: true }))

test('one record more that Score doesn’t know, at any place: no success', () => {
  fc.assert(
    fc.property(strange, fc.nat({ max: lines.length }), (record, at) => {
      expect(read([...lines.slice(0, at), record, ...lines.slice(at)]).counts).toBe(false)
    }),
    { numRuns: 500 },
  )
})

test('any known record after the result, or a turn without its beginning: no success', () => {
  for (const line of lines) expect(read([...lines, line]).counts, line).toBe(false)
  expect(read(lines.slice(1))).toEqual({
    ...{ lost: 'Antigravity began without naming its conversation', counts: false },
  })
})

test('the name in the note is a short plain word, or none of it', () => {
  fc.assert(
    fc.property(fc.string({ maxLength: 80 }), (event) => {
      fc.pre(!['init', 'step_update', 'result'].includes(event))
      const { lost } = read([JSON.stringify({ event })])
      expect(lost).toMatch(
        /^Antigravity sent something Score doesn’t know \(event (?:“[\w. […\]-]{1,60}”|with a name Score can’t show)\)$/,
      )
    }),
  )
  expect(read([JSON.stringify({ event: 'sk-abcdefghijklmnopqrstuvwx' })]).lost).not.toContain(
    'sk-abc',
  )
})
