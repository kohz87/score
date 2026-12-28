import type { CodingAgent } from '@score/contract'
import { cleanup, screen } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { mockFetch, renderInRoom } from '../../bold/room/room-test-utils.tsx'
import { json, personaAgent } from './coding-agent-test-helpers.ts'
import { CodingDanger } from './CodingDanger.tsx'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})
const goal = (id: string, agentId: string) => ({
  ...{ id, roomId: 'r', jobId: `chat-${id}`, agentId, name: agentId, text: `Tidy list ${id}` },
  ...{ state: 'running', paused: null },
})

test('before a removal it says that each goal in the agent’s chats ends too, and no other', async () => {
  const goals = [goal('one', 'builder'), goal('two', 'builder'), goal('three', 'reviewer')]
  vi.stubGlobal(
    'fetch',
    mockFetch(() => json({ asOfSeq: 1, goals })),
  )
  const coding = personaAgent() as unknown as CodingAgent
  renderInRoom(<CodingDanger coding={coding} onRemoved={() => undefined} />, ['/'])
  expect(
    (await screen.findAllByText(/It ends too, as not met/)).map((line) => line.textContent),
  ).toEqual([
    'Builder has a goal that hasn’t ended: “Tidy list one”. It ends too, as not met.',
    'Builder has a goal that hasn’t ended: “Tidy list two”. It ends too, as not met.',
  ])
})
