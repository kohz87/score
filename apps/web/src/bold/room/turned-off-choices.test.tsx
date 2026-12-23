import { CodingAgentSchema, type AgentSummary, type Room } from '@score/contract'
import { QueryClient } from '@tanstack/react-query'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import {
  agents,
  disposeRoomTest,
  jsonResponse,
  makeExchange,
  mockFetch,
  renderInRoom,
  room,
} from './room-test-utils.tsx'
import { TeamLeadDialog } from './RoomMenus.tsx'
import { job, setupRoomRequestsTest, stubRoom } from './RoomRequests-helpers.tsx'
import { RoomRequests } from './RoomRequests.tsx'
import { NewTeamDialog, TeamMembersDialog } from './TeamDialogs.tsx'
import { runTopicCommand, type TopicCommandContext } from './topic-commands.ts'

// RT.E1: an agent whose engine is turned off is offered nowhere it could only refuse.

setupRoomRequestsTest()
afterEach(() => {
  disposeRoomTest()
  vi.unstubAllGlobals()
})

const SENTENCE = 'Claude Code is turned off. You can turn it on in Settings › Connections.'
const old: AgentSummary = { ...agents[1]!, id: 'old', name: 'old', runtime: 'claude-code' }
const roster = [...agents, old]
const coding = CodingAgentSchema.parse({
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
  cli: { state: 'not_supported', version: null, testedVersions: [], problem: SENTENCE },
  heldGroups: [],
  createdAt: '2026-10-09T00:00:00.000Z',
})

const stub = () =>
  vi.stubGlobal(
    'fetch',
    mockFetch((url) => {
      const path = new URL(url, 'http://x').pathname
      if (path === '/api/agents') return jsonResponse({ asOfSeq: 1, items: roster })
      if (path === '/api/coding-agents') return jsonResponse({ items: [coding] })
      return new Response(null, { status: 404 })
    }),
  )
const offered = (role: string) =>
  screen.queryAllByRole(role as 'checkbox').map((item) => item.getAttribute('value'))

test('New room doesn’t offer it', async () => {
  stub()
  renderInRoom(<NewTeamDialog onClose={vi.fn()} onCreated={vi.fn()} />)
  await waitFor(() => expect(offered('checkbox')).toEqual(agents.map((agent) => agent.id)))
})

test('Members keeps one that is already in, so it can be taken out, and doesn’t offer another', async () => {
  stub()
  const team: Room = { ...room, members: [agents[0]!.id, 'old'], leadAgentId: agents[0]!.id }
  renderInRoom(<TeamMembersDialog room={team} onClose={vi.fn()} />)
  await waitFor(() => expect(offered('checkbox')).toContain('old'))
  const box = screen.getByRole('checkbox', { name: 'old' })
  expect((box as HTMLInputElement).checked).toBe(true)
  expect(box.hasAttribute('disabled')).toBe(false)
})

test('Members doesn’t offer one that isn’t in the team', async () => {
  stub()
  const team: Room = { ...room, members: [agents[0]!.id], leadAgentId: agents[0]!.id }
  renderInRoom(<TeamMembersDialog room={team} onClose={vi.fn()} />)
  await waitFor(() => expect(offered('checkbox')).toEqual(agents.map((agent) => agent.id)))
})

test('Team lead doesn’t offer it', async () => {
  stub()
  renderInRoom(<TeamLeadDialog room={room} onClose={vi.fn()} />)
  await waitFor(() => expect(offered('radio')).toEqual(agents.map((agent) => agent.id)))
})

// Clicked before the coding list is read, so the turned-off agent is still the first choice at that moment.
test('Reassign never sends it, even when picked before the list of turned-off agents arrived', async () => {
  const exchange = makeExchange({ pause: { reason: 'no_decision', options: ['reassign'] } })
  const base = stubRoom(exchange)
  let answer = () => {}
  const listed = new Promise<void>((resolve) => {
    answer = resolve
  })
  const posted: unknown[] = []
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    if (url === '/api/coding-agents') {
      await listed
      return jsonResponse({ items: [coding] })
    }
    if (url === `/api/exchanges/${exchange.id}/decision`) {
      posted.push(JSON.parse(String(init.body)))
      return jsonResponse({})
    }
    return base(url, init)
  })
  const others = agents.filter((agent) => agent.id !== exchange.from && agent.id !== exchange.to)
  renderInRoom(
    <RoomRequests
      roomId="room-1"
      jobs={[job]}
      agents={[old, ...others]}
      selectedJob="all"
      messages={[]}
    />,
  )
  fireEvent.click(await screen.findByRole('button', { name: /Reassign/ }))
  const select = screen.getByRole('combobox') as HTMLSelectElement
  answer()
  await waitFor(() =>
    expect([...select.options].map((option) => option.value)).not.toContain('old'),
  )
  expect(select.value).toBe(others[0]!.id)
  fireEvent.click(screen.getByRole('button', { name: /Reassign/ }))
  await waitFor(() => expect(posted).toHaveLength(1))
  expect(posted[0]).toMatchObject({ to: others[0]!.id })
})

test.each([
  ['lead', '@old', ['old']],
  ['add', '@old', []],
  ['effort', 'high', ['old']],
  ['model', 'opus', ['old']],
])('/%s refuses it with the server’s sentence and changes nothing', async (name, args, members) => {
  const fetched = vi.fn()
  vi.stubGlobal('fetch', fetched)
  const context: TopicCommandContext = {
    room: { ...room, members: [agents[0]!.id, ...members] },
    agents: roster,
    turnedOff: new Map([['old', SENTENCE]]),
    jobs: [],
    current: undefined,
    workspaces: [],
    queryClient: new QueryClient(),
    pick: vi.fn(),
    say: vi.fn(),
  }
  await expect(runTopicCommand(name, args, context, 'old')).rejects.toThrow(SENTENCE)
  expect(fetched).not.toHaveBeenCalled()
})
