import fc from 'fast-check'
import { describe, expect, test } from 'vitest'
import { fitHistory } from '../../src/runtimes/score/context.ts'
import { UNREADABLE } from '../../src/runtimes/score/providers/sdk-stream.ts'
import {
  MAYBE_RAN,
  NEVER_RAN,
  pairTools,
  type Message,
  type ToolEntry,
} from '../../src/runtimes/score/tool-pairs.ts'
import { fixture, KINDS, read, serve } from './providers/shared.ts'
import { checkPairs, readWire, turnsWithTools, type WireItem } from './requests-helpers.ts'

const itemsOf = (messages: readonly Message[]): WireItem[] =>
  messages.flatMap(({ role, parts }) =>
    parts.map((part): WireItem => {
      if (part.kind === 'tool_call') {
        expect(role).toBe('assistant')
        return { what: 'call', id: part.callId, name: part.name, args: part.args }
      }
      if (part.kind !== 'tool_result') return { what: 'text' }
      expect(role).toBe('tool')
      return { what: 'result', id: part.callId, text: part.text }
    }),
  )
const callsIn = (entries: readonly ToolEntry[]) =>
  entries.reduce((sum, { calls = [] }) => sum + calls.length, 0)

test('each call has exactly one result, right after it and in order, wherever the turn was cut (13 #8)', () => {
  let calls = 0
  fc.assert(
    fc.property(turnsWithTools(3), (turns) => {
      const entries = turns.flatMap((turn) => turn.entries)
      for (let end = 1; end <= entries.length; end += 1) {
        const stored = entries.slice(0, end)
        const messages = pairTools(stored)
        const found = checkPairs(itemsOf(messages), turns)
        // None is left out either.
        expect(found).toBe(callsIn(stored))
        calls += found
        for (const [index, { role }] of messages.entries())
          expect(role).not.toBe(messages[index - 1]?.role)
      }
    }),
    { numRuns: 100 },
  )
  expect(calls).toBeGreaterThan(1000)
})

describe.each(KINDS)('requests of %s with tools', (kind) => {
  test('the body that is sent has one result per call too, after a crash and `reset-history` (13 #8)', async () => {
    await fc.assert(
      fc.asyncProperty(
        turnsWithTools(3, 3),
        fc.nat(),
        fc.option(fc.integer({ min: 1, max: 2000 })),
        async (turns, cut, windowTokens) => {
          const past = turns.slice(0, -1).flatMap((turn) => turn.entries)
          const [question, ...steps] = turns.at(-1)!.entries
          const { messages } = fitHistory({
            system: 'S',
            history: past.slice(0, cut % (past.length + 1)),
            input: question!.text,
            steps: steps.slice(0, cut % (steps.length + 1)),
            windowTokens,
            maxOutputTokens: 8192,
            drop: 'none',
          })
          // Results that were left out for their size are tested with the context.
          if (JSON.stringify(messages).includes('[result left out')) return
          const served = serve(fixture(kind, 'text.sse'))
          expect((await read(kind, served.fetch, { ask: { messages } })).error).toBeNull()
          const items = readWire(kind, JSON.parse(String(served.sent[0]!.init.body)) as never)
          expect(checkPairs(items, turns)).toBe(
            itemsOf(messages).filter(({ what }) => what === 'call').length,
          )
        },
      ),
      { numRuns: 60 },
    )
  })
})

const entry = (role: ToolEntry['role'], more: Partial<ToolEntry> = {}): ToolEntry => ({
  seq: 0,
  turnId: 't',
  role,
  text: '',
  ...more,
})
const call = (callId: string, started = false) => ({ callId, name: 'shell', args: {}, started })
const result = (callId: string, text: string) => ({ callId, ok: true, text })
const textsOf = (messages: readonly Message[]) =>
  messages.flatMap(({ parts }) =>
    parts.flatMap((part) => (part.kind === 'tool_result' ? [[part.callId, part.text]] : [])),
  )

test('two calls with one id each keep their own result; what is missing is said truthfully', () => {
  const calls = [call('x'), call('x'), call('y', true), call('z')]
  const results = [result('x', 'first'), result('x', 'second'), result('nobody', 'stray')]
  const messages = pairTools([
    entry('user', { text: 'go' }),
    entry('tool', { results: [result('x', 'before its call')] }),
    entry('assistant', { calls }),
    entry('tool', { results }),
    entry('assistant', { calls: [call('x')] }),
    // Another turn's result, with the same id again.
    entry('tool', { turnId: 'other', results: [result('x', 'of another turn')] }),
  ])
  expect(textsOf(messages)).toEqual([
    ['c1_1', 'first'],
    ['c1_2', 'second'],
    ['c1_3', MAYBE_RAN],
    ['c1_4', NEVER_RAN],
    ['c2_1', NEVER_RAN],
  ])
})

test('the stored entries stay as they are, and unreadable arguments go back as an object', () => {
  const entries = [
    entry('user', { text: 'a' }),
    entry('user', { text: 'b' }),
    entry('assistant', { calls: [{ ...call('x'), args: UNREADABLE }] }),
  ]
  const before = JSON.stringify(entries)
  expect(pairTools(entries)[1]!.parts[0]).toMatchObject({ args: { kind: 'unreadable' } })
  expect(pairTools(entries)[0]!.parts).toEqual([{ kind: 'text', text: 'a\n\nb' }])
  expect(JSON.stringify(entries)).toBe(before)
})
