import fc from 'fast-check'
import { expect, test } from 'vitest'
import '../helpers/fast-check-seed.ts'
import { createAntigravityParser } from '../../src/runtimes/coding/antigravity.ts'
import { fixtureLines } from './coding-fixtures.ts'
import { verdictOf } from './coding-drivers-helpers.ts'

// RT.CC-2: a turn counts as a success only when every record of it is one Score knows, of one conversation, with the result
// last. Whatever is put in anywhere takes that away, whatever the program says at the end. RT.CC-8: except a kind of step
// that is new, which is shown, and what a sub-agent does in a conversation of its own.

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

const textOf = (records: string[]) => {
  const parser = createAntigravityParser('/work')
  const events = records.flatMap((line) => parser.parse(line))
  return {
    text: events.flatMap((event) => (event.kind === 'text' ? [event.text] : [])).join(''),
    reply: verdictOf(events)?.reply,
    tools: events.flatMap((event) => (event.kind === 'tool_start' ? [event.tool] : [])),
  }
}

test('a system message of a later turn is known, and what it says is no part of the answer (RT.CC-4, RT.CC-8)', () => {
  const second = fixtureLines('antigravity-second')
  expect(second.filter((line) => line.includes('system_message'))).toHaveLength(1)
  const whole = textOf(second)
  expect(whole.text).toBe('Still here.\n')
  const said = second.map((line) =>
    line.includes('"system_message"')
      ? JSON.stringify({
          event: 'step_update',
          step_update: {
            ...(JSON.parse(line) as { step_update: object }).step_update,
            text_delta: 'The sub-agent is ready.',
          },
        })
      : line,
  )
  expect(read(said)).toEqual({ lost: null, counts: true })
  expect(textOf(said)).toEqual(whole)
})

test('NEW CC-8: a sub-agent, and any kind of step that is new, is shown and doesn’t cost the answer', () => {
  const kinds = fc.oneof(
    fc.constantFrom('subagent', 'sub_agent', 'plan_update', 'sk-abcdefghijklmnopqrstuvwx'),
    not(['user_input', 'agent_response', 'tool', 'system_message']),
  )
  const ends = lines.findIndex((line) => line.includes('"result"'))
  const begins = lines.findIndex((line) => line.includes('"init"')) + 1
  const whole = textOf(lines)
  fc.assert(
    fc.property(
      kinds,
      fc.constantFrom('DONE', 'ERROR', 'CANCELLED'),
      fc.integer({ min: begins, max: ends }),
      (step_type, state, at) => {
        const own = { step_type, step_index: 99, text_delta: 'not the answer' }
        const put = [step(own), step({ ...own, state })]
        const records = [...lines.slice(0, at), ...put, ...lines.slice(at)]
        expect(read(records)).toEqual({ lost: null, counts: true })
        const seen = textOf(records)
        expect(seen).toMatchObject({ text: whole.text, reply: whole.reply })
        expect(seen.tools).toHaveLength(whole.tools.length + 1)
        expect(seen.tools.join(' ')).not.toContain('sk-abc')
      },
    ),
    { numRuns: 300 },
  )
  expect(textOf([lines[begins - 1]!, step({ step_type: 'subagent' })]).tools).toEqual(['Sub-agent'])
})

test('NEW CC-8: what a sub-agent does in its own conversation is no part of the answer, and its result is not the turn’s', () => {
  const ends = lines.findIndex((line) => line.includes('"result"'))
  const theirs = { conversation_id: 'bbbbbbbb-3333-4333-8333-000000000003', step_index: 0 }
  const before = [...lines.slice(0, ends), step({ step_type: 'subagent', step_index: 98 })]
  const records = [...before, step({ ...theirs, text_delta: 'Theirs.' }), ...lines.slice(ends)]
  expect(read(records)).toEqual({ lost: null, counts: true })
  expect(textOf(records)).toMatchObject({ text: textOf(lines).text, reply: textOf(lines).reply })
  // Without a sub-agent nobody else may speak here.
  expect(read([...lines.slice(0, ends), step(theirs), ...lines.slice(ends)]).counts).toBe(false)
  const end = JSON.parse(lines[ends]!) as { result: object }
  const wrong = { ...end, result: { ...end.result, conversation_id: theirs.conversation_id } }
  expect(read([...before, JSON.stringify(wrong)]).counts).toBe(false)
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
