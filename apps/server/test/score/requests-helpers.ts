import fc from 'fast-check'
import { expect } from 'vitest'
import type { StoredCall, StoredResult, ToolEntry } from '../../src/runtimes/score/tool-pairs.ts'
import type { ProviderKind } from '../../src/runtimes/score/types.ts'

/** What a crash, a Stop, `reset-history` or a mistake can leave: missing, doubled, foreign and misplaced results. */
interface Step {
  text: string
  calls: { id: number; started: boolean; copies: number }[]
  oneEntry: boolean
  stray: boolean
  late: boolean
}
const step: fc.Arbitrary<Step> = fc.record({
  text: fc.constantFrom('', ' ', 'I will look.'),
  calls: fc.array(
    fc.record({
      // Few ids, so that some calls of a step have the same one; 100 stands for "one of its own".
      id: fc.oneof({ weight: 4, arbitrary: fc.constant(100) }, { weight: 1, arbitrary: fc.nat(2) }),
      started: fc.boolean(),
      copies: fc.constantFrom(1, 1, 1, 0, 2),
    }),
    { maxLength: 16 },
  ),
  oneEntry: fc.boolean(),
  stray: fc.boolean(),
  late: fc.boolean(),
})

export interface Expected {
  name: string
  args: unknown
  /** Null when two calls of the step share an id: then only the note or a result under that id is right. */
  result: string | null
  started: boolean
}
export interface MadeTurn {
  entries: ToolEntry[]
  /** By the `where` in a call's arguments. */
  expected: Map<string, Expected>
}

function makeTurn(turn: number, steps: Step[]): MadeTurn {
  const turnId = `t${turn}`
  const entries: ToolEntry[] = [{ seq: 0, turnId, role: 'user', text: `question ${turn}` }]
  const expected = new Map<string, Expected>()
  for (const [s, { text, calls, oneEntry, stray, late }] of steps.entries()) {
    const stored: StoredCall[] = []
    const results: StoredResult[] = []
    for (const [c, { id, started, copies }] of calls.entries()) {
      const where = `${turn}.${s}.${c}`
      const callId = id === 100 ? `call-own-${c}` : `call-${id}`
      const args = { where }
      stored.push({ callId, name: 'read_file', args, started })
      const shared = calls.filter((other) => other.id === id).length > 1 && id !== 100
      expected.set(where, {
        name: 'read_file',
        args,
        started,
        result: shared ? null : copies > 0 ? `result ${where} copy 0` : '',
      })
      for (let n = 0; n < copies; n += 1)
        results.push({ callId, ok: n === 0, text: `result ${where} copy ${n}` })
    }
    if (stray) results.push({ callId: 'call-nobody', ok: true, text: 'stray' })
    entries.push({ seq: 0, turnId, role: 'assistant', text, calls: stored })
    if (oneEntry) entries.push({ seq: 0, turnId, role: 'tool', text: '', results })
    else
      for (const r of results)
        entries.push({ seq: 0, turnId, role: 'tool', text: '', results: [r] })
    if (late) {
      entries.push({ seq: 0, turnId, role: 'assistant', text: 'Hm.' })
      const again = [{ callId: 'call-own-0', ok: true, text: 'late' }]
      entries.push({ seq: 0, turnId, role: 'tool', text: '', results: again })
    }
  }
  return { entries, expected }
}

export const turnsWithTools = (maxTurns = 4, maxSteps = 4) =>
  fc
    .array(fc.array(step, { maxLength: maxSteps }), { minLength: 1, maxLength: maxTurns })
    .map((turns) => turns.map((steps, turn) => makeTurn(turn, steps)))

export type WireItem =
  | { what: 'text' }
  | { what: 'call'; id: string; name: string; args: unknown }
  | { what: 'result'; id: string; text: string }

interface Loose {
  [name: string]: unknown
}
const list = (value: unknown) => (Array.isArray(value) ? value : []) as Loose[]
const parsed = (value: unknown) => JSON.parse(String(value)) as unknown

/** The conversation in a request body, read from each vendor's own format and without a look at the adapters. */
export function readWire(kind: ProviderKind, body: Loose): WireItem[] {
  switch (kind) {
    case 'anthropic':
      return list(body.messages).flatMap((message) =>
        list(message.content).map((block): WireItem => {
          if (block.type === 'tool_use') {
            expect(message.role).toBe('assistant')
            return {
              what: 'call',
              id: String(block.id),
              name: String(block.name),
              args: block.input,
            }
          }
          if (block.type !== 'tool_result') return { what: 'text' }
          expect(message.role).toBe('user')
          return { what: 'result', id: String(block.tool_use_id), text: String(block.content) }
        }),
      )
    case 'google':
      return list(body.contents).flatMap((content) =>
        list(content.parts).map((part): WireItem => {
          const call = part.functionCall as Loose | undefined
          const answer = part.functionResponse as Loose | undefined
          if (call) {
            expect(content.role).toBe('model')
            return { what: 'call', id: String(call.id), name: String(call.name), args: call.args }
          }
          if (!answer) return { what: 'text' }
          expect(content.role).toBe('user')
          const { content: good, error } = answer.response as Loose
          return { what: 'result', id: String(answer.id), text: String(good ?? error) }
        }),
      )
    case 'openai':
      return list(body.input).map((item): WireItem => {
        if (item.type === 'function_call')
          return {
            what: 'call',
            id: String(item.call_id),
            name: String(item.name),
            args: parsed(item.arguments),
          }
        if (item.type !== 'function_call_output') return { what: 'text' }
        // Its package has no other way to say that a call failed.
        const output = String(item.output)
        const failed = output.startsWith('{"error":')
        const text = failed ? String((parsed(output) as Loose).error) : output
        return { what: 'result', id: String(item.call_id), text }
      })
    case 'openai-compatible':
      return list(body.messages).flatMap((message): WireItem[] => {
        if (message.role === 'tool')
          return [
            { what: 'result', id: String(message.tool_call_id), text: String(message.content) },
          ]
        const calls = list(message.tool_calls).map((call): WireItem => {
          const { name, arguments: args } = call.function as Loose
          return { what: 'call', id: String(call.id), name: String(name), args: parsed(args) }
        })
        return [...(message.content ? [{ what: 'text' } as const] : []), ...calls]
      })
  }
}

/** 13 #8: right after its calls come their results, one each and in order, under ids that Score made. */
export function checkPairs(items: readonly WireItem[], turns: readonly MadeTurn[]): number {
  const waiting: Extract<WireItem, { what: 'call' }>[] = []
  const ids = new Set<string>()
  let answering = false
  for (const item of items) {
    if (item.what === 'result') {
      answering = true
      const call = waiting.shift()
      expect(item.id).toBe(call?.id)
      const { where } = call!.args as { where: string }
      const made = turns[Number(where.split('.')[0])]!.expected.get(where)!
      expect([call!.name, call!.args]).toEqual([made.name, made.args])
      const note = made.started
        ? 'Score restarted; whether this finished is unknown'
        : 'This never ran'
      if (made.result === null)
        expect(item.text === note || item.text.startsWith('result ')).toBe(true)
      else if (item.text !== note || made.result === '') expect(item.text).toBe(made.result || note)
      continue
    }
    if (item.what === 'text' || answering) expect(waiting).toEqual([])
    answering = false
    if (item.what === 'text') continue
    expect(item.id).toMatch(/^c\d+_\d+$/)
    expect(ids.has(item.id)).toBe(false)
    ids.add(item.id)
    waiting.push(item)
  }
  expect(waiting).toEqual([])
  return ids.size
}
