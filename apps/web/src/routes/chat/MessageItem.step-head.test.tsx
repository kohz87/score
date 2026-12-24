import { cleanup, fireEvent, render } from '@testing-library/react'
import fc from 'fast-check'
import { afterEach, beforeEach, expect, test } from 'vitest'
import type { AgentSummary, Message, MessagePart } from '@score/contract'
import { MessageItem } from './MessageItem.tsx'
import { partKey } from './MessageParts.tsx'

// RT.U1-2 review fixes: the step's target, the head past the server's cap and what is announced. The last test pins how
// open state behaves when a call is inserted (invariant 12, open).

const tool = (name: string, more: object = {}): MessagePart =>
  ({
    kind: 'tool',
    tool: name,
    args: `${name} --flag`,
    result: null,
    status: 'ok',
    ...more,
  }) as MessagePart
const calls = (n: number) => Array.from({ length: n }, (_, i) => tool(`call-${i}`))
const text: MessagePart = { kind: 'text', text: 'Looking now.' }
const thought: MessagePart = { kind: 'thinking', text: 'hm' }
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
const show = (parts: MessagePart[], streaming = false) =>
  render(<MessageItem message={make(parts, streaming)} agents={agents} />)
const heads = () =>
  [...document.querySelectorAll('.chat-step-head')].map((head) => head.textContent)
const targets = () =>
  [...document.querySelectorAll('.chat-step-target')].map((target) => target.textContent)

beforeEach(() => void (reply += 1))
afterEach(cleanup)

test('a call with no arguments shows its full tool name as the target', () => {
  show([tool('github.search_files', { args: '' })])
  expect(targets()).toEqual(['github.search_files'])
})

test('property: with empty arguments the target is the full tool name', () => {
  fc.assert(
    fc.property(fc.string({ minLength: 1 }), fc.string(), (name, args) => {
      show([tool(name, { args })])
      expect(targets()).toEqual([args || name])
      cleanup()
    }),
    { numRuns: 40 },
  )
})

test('neither the head nor a step is announced inside a streaming reply; the agent’s words are', () => {
  show([thought, tool('read', { status: 'running' }), text], true)
  const nearest = (selector: string) =>
    document.querySelector(selector)!.closest('[aria-live]')!.getAttribute('aria-live')
  for (const one of ['.chat-step-head', '.chat-thinking', '.chat-tool'])
    expect(nearest(one)).toBe('off')
  expect(nearest('.chat-md, .chat-text')).toBe('polite')
})

test('under the cap the count is exact, and at the cap it is a floor', () => {
  show([...calls(29), text], true)
  expect(heads()).toEqual(['builder done · 29 steps'])
  cleanup()
  show(calls(30), true)
  expect(heads()).toEqual(['builder  working · 30+ steps'])
  cleanup()
  show(calls(30))
  expect(heads()).toEqual(['builder done · 30+ steps'])
})

test('nested calls count toward the cap', () => {
  const nested = calls(10).map((_, i) =>
    tool(`inner-${i}`, { callId: `n${i}`, parentCallId: 'agent' }),
  )
  show([tool('Agent', { callId: 'agent' }), ...nested, ...calls(19)], true)
  expect(heads()).toEqual(['builder  working · 20+ steps'])
})

test('only the last run can have been cut', () => {
  show([...calls(20), text, ...calls(9), tool('last'), text, thought], true)
  expect(heads()).toEqual(['builder done · 20 steps', 'builder  working · 10+ steps'])
})

test('a call inserted before an opened step takes over its open state (invariant 12, open)', () => {
  // Parts are keyed by position among their kind and Hermes calls have no id, so this is what happens today. Replies only
  // append calls. A full fix needs the stored `seq` in the contract; then this test changes to expect `read` still open.
  const before = [tool('read')]
  const after = [tool('grep'), tool('read')]
  expect(partKey(after, 0)).toBe(partKey(before, 0))
  const { rerender } = render(<MessageItem message={make(before, true)} agents={agents} />)
  const details = document.querySelector('details')!
  details.open = true
  fireEvent(details, new Event('toggle'))
  rerender(<MessageItem message={make(after, true)} agents={agents} />)
  const open = [...document.querySelectorAll('details')].map((details) => [
    details.querySelector('summary')!.title,
    details.open,
  ])
  expect(open).toEqual([
    ['grep', true],
    ['read', false],
  ])
})
