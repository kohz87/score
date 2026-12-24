import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import fc from 'fast-check'
import { afterEach, beforeEach, expect, test } from 'vitest'
import type { AgentSummary, Message, MessagePart } from '@score/contract'
import { MessageItem } from './MessageItem.tsx'

// RT.U1-2: one-line steps in a reply.

const tool = (name: string, status: 'running' | 'ok' | 'error' = 'ok'): MessagePart => ({
  kind: 'tool',
  tool: name,
  args: `${name} --flag`,
  result: `${name} result`,
  status,
})
const text: MessagePart = { kind: 'text', text: 'Looking now.' }
// What a person opens is kept by the message's id, so every test and every run of a property has a message of its own.
let reply = 0
const make = (parts: MessagePart[], streaming = false): Message => ({
  id: `reply-${reply}`,
  roomId: 'general',
  author: { kind: 'agent', agentId: 'builder' },
  to: [],
  parts,
  createdAt: '2026-10-09T10:00:00.000Z',
  streaming,
  progressAt: new Date().toISOString(),
  refs: [],
})
const agents = [
  { id: 'builder', name: 'builder', style: { color: '#19C39A', shape: 'triangle' } },
] as unknown as AgentSummary[]
const detailsOf = (name: string) => screen.getByTitle(name).closest('details')!
const heads = () =>
  [...document.querySelectorAll('.chat-step-head')].map((head) => head.textContent)

/** Opens a step the way a click does (jsdom does not toggle `details` itself). */
function openStep(name: string) {
  const details = detailsOf(name)
  details.open = true
  fireEvent(details, new Event('toggle'))
  return details
}

beforeEach(() => void (reply += 1))
afterEach(cleanup)

test('a closed step is one line: mark, verb, target; the tool’s own name is only its tooltip', () => {
  render(<MessageItem message={make([tool('mcp__files__read_file')])} agents={agents} />)
  const summary = screen.getByTitle('mcp__files__read_file')
  expect(summary.querySelector('.chat-step-mark')!.textContent).toBe('✓')
  expect(summary.querySelector('.chat-step-verb')!.textContent).toBe('Read')
  expect(summary.querySelector('.chat-step-target')!.textContent).toBe(
    'mcp__files__read_file --flag',
  )
  expect(summary.querySelector('code')).toBeNull()
  expect(document.querySelector('.chat-step-detail')!.textContent).toBe(
    'mcp__files__read_file --flagmcp__files__read_file result',
  )
})

test('one head per run of steps, with the agent, working or done, and the count', () => {
  const nested = [
    { ...tool('Agent'), callId: 'c1' },
    { ...tool('bash'), callId: 'c2', parentCallId: 'c1' },
    { ...tool('grep'), callId: 'c3' },
  ] as MessagePart[]
  const { rerender } = render(
    <MessageItem
      message={make([...nested, text, tool('edit', 'running')], true)}
      agents={agents}
    />,
  )
  // The nested call is not a step of the run, and its row draws no head and no rail.
  expect(heads()).toEqual(['builder done · 2 steps', 'builder  working · 1 step'])
  expect(detailsOf('bash').parentElement!.className).toBe('chat-subagent-calls')
  expect(detailsOf('grep').parentElement!.className).toBe('chat-run-body')
  rerender(
    <MessageItem message={make([...nested, text, tool('edit', 'running')])} agents={agents} />,
  )
  expect(heads()).toEqual(['builder done · 2 steps', 'builder done · 1 step'])
})

test('an opened step stays open when text arrives before it and when the reply finishes', () => {
  const { rerender } = render(
    <MessageItem message={make([tool('read'), tool('grep', 'running')], true)} agents={agents} />,
  )
  const first = openStep('read')
  const second = openStep('grep')
  // Text before the first step, and between the two, so the second becomes the head of its own run.
  const parts = [text, tool('read'), text, tool('grep', 'running')]
  rerender(<MessageItem message={make(parts, true)} agents={agents} />)
  expect(heads()).toHaveLength(2)
  expect(detailsOf('read')).toBe(first)
  expect(second.open).toBe(true)
  expect([detailsOf('read').open, detailsOf('grep').open]).toEqual([true, true])
  rerender(<MessageItem message={make(parts)} agents={agents} />)
  expect([detailsOf('read').open, detailsOf('grep').open]).toEqual([true, true])
})

// Calls have their own names, so a step can be found again by its title after parts move around it.
type Kind = 'call' | 'sub-agent' | 'text' | 'thinking'
const partsOf = (kinds: Kind[]): MessagePart[] =>
  kinds.flatMap((kind, i): MessagePart[] => {
    if (kind === 'text') return [{ kind: 'text', text: `note ${i}` }]
    if (kind === 'thinking') return [{ kind: 'thinking', text: `thought ${i}` }]
    const call = { ...tool(`call-${i}`), callId: `c${i}` } as MessagePart
    if (kind === 'call') return [call]
    const inner = { ...tool(`inner-${i}`), callId: `n${i}`, parentCallId: `c${i}` } as MessagePart
    return [call, inner]
  })
const kindArb = fc.constantFrom<Kind>('call', 'sub-agent', 'text', 'thinking')

test('property: one head per run, and nested calls are never on a rail', () => {
  fc.assert(
    fc.property(fc.array(kindArb, { maxLength: 8 }), (kinds) => {
      render(<MessageItem message={make(partsOf(kinds))} agents={agents} />)
      // A run is thoughts and steps up to the next text; a thought alone is one line already and has no head.
      const runs = kinds
        .map((kind) => (kind === 'text' ? ' ' : kind === 'thinking' ? 't' : 's'))
        .join('')
        .split(' ')
        .filter((run) => run !== '')
      expect(heads()).toHaveLength(runs.filter((run) => run !== 't').length)
      expect(document.querySelectorAll('.chat-run-body > details')).toHaveLength(
        runs.join('').length,
      )
      expect(document.querySelector('.chat-subagent-calls :is(.chat-run, button)')).toBeNull()
      cleanup()
      reply += 1
    }),
    { numRuns: 40 },
  )
})

test('property: an opened step stays open while text and thinking arrive anywhere', () => {
  const inserts = fc.array(fc.tuple(fc.nat(20), fc.constantFrom('text', 'thinking')), {
    minLength: 1,
    maxLength: 5,
  })
  fc.assert(
    fc.property(fc.integer({ min: 1, max: 5 }), fc.nat(), inserts, (count, pick, added) => {
      const parts = partsOf(Array.from({ length: count }, () => 'call'))
      const { rerender } = render(<MessageItem message={make(parts, true)} agents={agents} />)
      const name = `call-${pick % count}`
      const opened = openStep(name)
      for (const [at, kind] of added) {
        const extra: MessagePart =
          kind === 'text' ? { kind: 'text', text: 'more' } : { kind: 'thinking', text: 'hm' }
        parts.splice(at % (parts.length + 1), 0, extra)
        rerender(<MessageItem message={make([...parts], true)} agents={agents} />)
      }
      rerender(<MessageItem message={make([...parts])} agents={agents} />)
      expect(opened.open).toBe(true)
      expect(detailsOf(name).open).toBe(true)
      cleanup()
      reply += 1
    }),
    { numRuns: 40 },
  )
})
