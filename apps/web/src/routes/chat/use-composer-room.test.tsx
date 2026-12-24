import type { AgentSummary } from '@score/contract'
import { QueryClientProvider } from '@tanstack/react-query'
import { renderHook } from '@testing-library/react'
import type { ReactNode } from 'react'
import { expect, test } from 'vitest'
import { createQueryClient } from '../../data/query-client.ts'
import { useComposerRoom } from './use-composer-room.ts'

const agents = ['lead', 'builder'].map((id) => ({ id, name: id }) as AgentSummary)
const KEY = ['made-up', 'messages']
/** Whom the box names, when builder wrote last. */
function named(leadAgentId: string | null, to: string[] = []) {
  const client = createQueryClient()
  const items = [{ streaming: false, author: { kind: 'agent', agentId: 'builder' } }]
  client.setQueryData(KEY, { data: { items } })
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  )
  const props = { roomId: 'r', messagesKey: KEY, agents, leadAgentId, to, setNotice: () => {} }
  return renderHook(() => useComposerRoom(props), { wrapper }).result.current.subject
}

test('U3-17: the box names who gets the message: the lead without a name, whoever wrote last only where nobody leads', () => {
  expect(named('lead')).toBe('lead')
  expect(named('lead', ['builder'])).toBe('builder')
  expect(named(null)).toBe('builder')
  expect(named('gone')).toBe('builder')
})
