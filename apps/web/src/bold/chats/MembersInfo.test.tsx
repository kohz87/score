import { fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import {
  agents,
  disposeRoomTest,
  jsonResponse,
  mockFetch,
  renderInRoom,
  room,
} from '../room/room-test-utils.tsx'
import { MembersInfo } from './MembersInfo.tsx'

/** Decision 178, part 4: Chat info › Members opens by itself when an agent here runs at another effort, and says so folded. */
beforeEach(() => window.localStorage.clear())
afterEach(() => {
  disposeRoomTest()
  vi.unstubAllGlobals()
})

function stubEfforts(items: { roomId: string; agentId: string; effort: string }[]) {
  vi.stubGlobal(
    'fetch',
    mockFetch((url) => {
      if (url === '/api/rooms/room-1/efforts') return jsonResponse({ asOfSeq: 0, items })
      return jsonResponse({ asOfSeq: 0, items: [] })
    }),
  )
}

test('with a member set differently the section starts open and its folded header says how many', async () => {
  stubEfforts([{ roomId: 'room-1', agentId: 'reviewer', effort: 'high' }])
  renderInRoom(<MembersInfo room={room} agents={agents} />, ['/b'])
  const toggle = await screen.findByRole('button', { name: /Members/ })
  expect(toggle.getAttribute('aria-expanded')).toBe('true')
  expect(screen.getByText('high')).toBeTruthy()
  fireEvent.click(toggle)
  expect(toggle.getAttribute('aria-expanded')).toBe('false')
  expect(toggle.textContent).toContain(`Members · ${room.members.length} · 1 set differently here`)
})

test('with none set the section folds as it always has, and its header only counts the members', async () => {
  stubEfforts([])
  renderInRoom(<MembersInfo room={room} agents={agents} />, ['/b'])
  const toggle = await screen.findByRole('button', { name: /Members/ })
  expect(toggle.getAttribute('aria-expanded')).toBe('false')
  expect(toggle.textContent).toContain(`Members · ${room.members.length}`)
  expect(toggle.textContent).not.toContain('set differently')
})

// RT.E1: a setting left on a turned-off engine can never apply, so it is neither tagged nor counted.
test('a turned-off agent has no effort tag and isn’t counted as set differently', async () => {
  const old = { ...agents[0]!, id: 'old', name: 'old', runtime: 'claude-code' as const }
  const coding = {
    id: 'old',
    name: 'old',
    role: '',
    instructions: '',
    instructionsEtag: 'e',
    runtime: 'claude-code',
    workspace: '/w',
    permission: 'workspace-write',
    model: null,
    style: { color: '#19C39A', shape: 'hexagon' },
    quota: '',
    quotaFloorPercent: 10,
    cli: { state: 'not_supported', version: null, testedVersions: [], problem: 'Turned off.' },
    heldGroups: [],
    createdAt: '2026-10-09T00:00:00.000Z',
  }
  vi.stubGlobal(
    'fetch',
    mockFetch((url) => {
      if (url === '/api/coding-agents') return jsonResponse({ items: [coding] })
      if (url === '/api/rooms/room-1/efforts')
        return jsonResponse({
          asOfSeq: 0,
          items: [
            { roomId: 'room-1', agentId: 'old', effort: 'high' },
            { roomId: 'room-1', agentId: 'reviewer', effort: 'low' },
          ],
        })
      return jsonResponse({ asOfSeq: 0, items: [] })
    }),
  )
  renderInRoom(
    <MembersInfo room={{ ...room, members: ['reviewer', 'old'] }} agents={[...agents, old]} />,
    ['/b'],
  )
  const toggle = await screen.findByRole('button', { name: /Members/ })
  // The other member's setting shows the efforts were read; only theirs is tagged and counted.
  expect(await screen.findByText('low')).toBeTruthy()
  await waitFor(() => expect(screen.queryByText('high')).toBeNull())
  fireEvent.click(toggle)
  expect(toggle.textContent).toContain('1 set differently here')
})
