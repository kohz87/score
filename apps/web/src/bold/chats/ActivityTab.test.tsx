import type { AgentSummary, Message, MessagePart } from '@score/contract'
import { cleanup, render, screen, within } from '@testing-library/react'
import { afterEach, expect, test } from 'vitest'
import { ActivityTab } from './ActivityTab.tsx'

afterEach(cleanup)

function agent(id: string, name: string): AgentSummary {
  return {
    id,
    name,
    status: 'idle',
    style: { color: '#6B4EFF', shape: 'circle-dot' },
  } as unknown as AgentSummary
}

function message(
  id: string,
  author: Message['author'],
  parts: MessagePart[],
  streaming = false,
): Message {
  return {
    id,
    roomId: 'r1',
    author,
    to: [],
    parts,
    createdAt: '2026-12-22T10:00:00.000Z',
    streaming,
    refs: [],
  }
}

const call = (
  tool: string,
  args: string,
  status: 'running' | 'ok' | 'error' = 'ok',
): MessagePart => ({
  kind: 'tool',
  tool,
  args,
  result: null,
  status,
})

test('one line per tool call: verb, target, and the status word for screen readers', () => {
  const messages = [
    message('m1', { kind: 'agent', agentId: 'builder' }, [
      call('read_file', 'src/a.ts'),
      call('bash', 'pnpm test', 'error'),
    ]),
  ]
  render(<ActivityTab messages={messages} agents={[agent('builder', 'Builder')]} older={false} />)
  const rows = screen.getAllByRole('listitem')
  expect(rows).toHaveLength(2)
  expect(within(rows[0] as HTMLElement).getByText('Read')).toBeTruthy()
  expect(within(rows[0] as HTMLElement).getByText('src/a.ts')).toBeTruthy()
  expect(within(rows[0] as HTMLElement).getByText('Done')).toBeTruthy()
  expect(within(rows[1] as HTMLElement).getByText('Failed')).toBeTruthy()
  expect(screen.getByText('Every step in this chat')).toBeTruthy()
})

test('an agent step carries its agent glyph; a person\u2019s step does not', () => {
  const messages = [
    message('m1', { kind: 'agent', agentId: 'builder' }, [call('grep', 'needle')]),
    message('m2', { kind: 'you' }, [call('bash', 'ls')]),
  ]
  render(<ActivityTab messages={messages} agents={[agent('builder', 'Builder')]} older={false} />)
  const rows = screen.getAllByRole('listitem')
  expect(within(rows[0] as HTMLElement).getByRole('img', { name: /Builder/ })).toBeTruthy()
  expect(within(rows[1] as HTMLElement).queryByRole('img')).toBeNull()
})

test('empty chat says so; older messages add the note', () => {
  const { rerender } = render(<ActivityTab messages={[]} agents={[]} older={false} />)
  expect(screen.getByText('No steps yet.')).toBeTruthy()
  expect(screen.queryByText(/earlier messages/)).toBeNull()
  rerender(<ActivityTab messages={[]} agents={[]} older />)
  expect(
    screen.getByText('Steps of earlier messages show once you scroll up to them.'),
  ).toBeTruthy()
})

test('a running call in a message still streaming reads Running', () => {
  const messages = [
    message('m1', { kind: 'agent', agentId: 'builder' }, [call('bash', 'x', 'running')], true),
  ]
  render(<ActivityTab messages={messages} agents={[agent('builder', 'Builder')]} older={false} />)
  expect(screen.getByText('Running')).toBeTruthy()
})
