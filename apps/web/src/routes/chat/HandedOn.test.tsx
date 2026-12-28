import type { AgentSummary, Message } from '@score/contract'
import { screen } from '@testing-library/react'
import { afterEach, expect, test } from 'vitest'
import { disposeRoomTest, renderInRoom } from '../../bold/room/room-test-utils.tsx'
import { Part } from './MessageParts.tsx'

afterEach(disposeRoomTest)
const agents = [
  { id: 'atlas', name: 'Atlas', runtime: 'codex', engine: 'codex' },
  { id: 'birch', name: 'Birch', runtime: 'codex', engine: 'codex' },
] as unknown as AgentSummary[]
const block = '```score-action\n{"action":"ask","to":"birch","question":"Look at round 3."}\n```'

function show(text: string, over: object = {}, team = agents) {
  const message = {
    ...{ id: 'm1', roomId: 'r1', author: { kind: 'agent', agentId: 'atlas' }, to: [], refs: [] },
    ...{ parts: [{ kind: 'text', text }], streaming: false, createdAt: '2026-10-24T09:00:00.000Z' },
    ...over,
  } as unknown as Message
  return renderInRoom(
    <Part
      {...{ message, agents: team, nested: [], authorName: 'Atlas' }}
      {...{ part: message.parts[0]!, readOnly: false, bold: true, previous: false }}
    />,
    ['/b'],
  )
}

test('what a coding agent hands on is the ordinary line, never its block', () => {
  const { container } = show(`Here it is.\n\n${block}`)
  expect(screen.getByText('Here it is.')).toBeTruthy()
  expect(container.querySelector('summary')?.textContent).toContain('AskedBirch: Look at round 3.')
  expect(container.textContent).not.toMatch(/score-action|"to"/)
})
test('a run that failed handed nothing on', () => {
  const parts = [
    { kind: 'text', text: block },
    { kind: 'text', text: 'This run failed: Broken' },
  ]
  const { container } = show('', { parts })
  expect(container.querySelector('.chat-tool-status')?.textContent).toBe('Failed')
})
test('an agent with tools of its own only wrote a text', () => {
  const team = [{ ...agents[0]!, runtime: 'hermes', engine: 'hermes' }] as AgentSummary[]
  expect(show(block, {}, team).container.querySelector('summary')).toBeNull()
})
