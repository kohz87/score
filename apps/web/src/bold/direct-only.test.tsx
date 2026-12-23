import {
  ENGINE_CAPABILITIES,
  EngineSchema,
  RuntimeSchema,
  type AgentSummary,
} from '@score/contract'
import { QueryClient } from '@tanstack/react-query'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { NodeAgentSettings } from '../routes/workflows/NodeAgentSettings.tsx'
import type { AgentNode } from '../routes/workflows/node-inspector-types.ts'
import { NewTaskDialog } from './BoldTaskEdit.tsx'
import { TaskEditForm } from './BoldTaskEditForm.tsx'
import { BoldWorkspaces } from './BoldWorkspaces.tsx'
import {
  DIRECT_ONLY,
  directOnlyNote,
  isDirectOnly,
  neverRewinds,
  offersCompact,
} from './direct-only.ts'
import { DIRECT_CHATS_ONLY, scoreCan } from './engine-can-test-helpers.ts'
import {
  agents,
  disposeRoomTest,
  jsonResponse,
  mockFetch,
  renderInRoom,
  room,
} from './room/room-test-utils.tsx'
import { TeamLeadDialog } from './room/RoomDialogs.tsx'
import { NewTeamDialog, TeamMembersDialog } from './room/TeamDialogs.tsx'
import { runTopicCommand, type TopicCommandContext } from './room/topic-commands.ts'

// NEW-1: an agent that has only direct chats stands in every picker with its reason, and can't be chosen in any. Score's own
// engine stands in for one: what it can do by now is in engine-pickers.test.tsx.

scoreCan(DIRECT_CHATS_ONLY)

afterEach(() => {
  disposeRoomTest()
  vi.unstubAllGlobals()
})
const helper: AgentSummary = {
  ...agents[1]!,
  id: 'helper',
  name: 'helper',
  status: 'idle',
  runtime: 'score',
  engine: 'score',
}
// First in the list, where a picker's first choice would take it.
const roster = [helper, ...agents]
const stub = () =>
  vi.stubGlobal(
    'fetch',
    mockFetch((url) => {
      const path = new URL(url, 'http://x').pathname
      if (path === '/api/agents') return jsonResponse({ asOfSeq: 1, items: roster })
      if (path === '/api/coding-agents') return jsonResponse({ items: [] })
      if (path === '/api/workspaces')
        return jsonResponse({
          workspaces: [
            { id: 'w', name: 'feed', path: '/work/feed', agentIds: ['lead'], roomIds: [] },
          ],
        })
      return new Response(null, { status: 404 })
    }),
  )
const box = (role: string, value: string) =>
  screen.getAllByRole<HTMLInputElement>(role).find((item) => item.getAttribute('value') === value)!
const option = (value: string) =>
  screen.getAllByRole<HTMLOptionElement>('option').find((item) => item.value === value)!

test('every engine: who is barred, who has Compact and who never rewinds follows its capabilities', () => {
  for (const engine of EngineSchema.options) {
    const can = ENGINE_CAPABILITIES[engine]
    const agent = { engine, runtime: engine }
    expect(isDirectOnly(agent), engine).toBe(!can.rooms && !can.worker)
    expect(directOnlyNote(agent)).toBe(isDirectOnly(agent) ? ` · ${DIRECT_ONLY}` : '')
    expect(neverRewinds(agent)).toBe(can.rewind === 'no')
    // The programs' own meter keeps its Compact, as before.
    expect(offersCompact(agent)).toBe(can.compact || !can.ownProviders)
  }
  expect(isDirectOnly(helper)).toBe(true)
  // An engine Score no longer offers is turned off, which is said elsewhere.
  for (const runtime of RuntimeSchema.options)
    if (!EngineSchema.safeParse(runtime).success) expect(isDirectOnly({ runtime })).toBe(false)
})

test('New room, Members and Team lead name it with the reason and can’t take it', async () => {
  stub()
  for (const [role, dialog] of [
    ['checkbox', <NewTeamDialog key="n" onClose={vi.fn()} onCreated={vi.fn()} />],
    ['checkbox', <TeamMembersDialog key="m" room={room} onClose={vi.fn()} />],
    ['radio', <TeamLeadDialog key="l" room={room} onClose={vi.fn()} />],
  ] as const) {
    const { unmount } = renderInRoom(dialog)
    await waitFor(() => expect(box(role, 'helper')).toBeDefined())
    expect(box(role, 'helper').disabled).toBe(true)
    expect(box(role, 'helper').checked).toBe(false)
    expect(box(role, 'helper').closest('label')!.textContent).toContain(DIRECT_ONLY)
    expect(box(role, 'reviewer').disabled).toBe(false)
    unmount()
  }
})

test('one that is in a room all the same can be taken out', async () => {
  stub()
  renderInRoom(
    <TeamMembersDialog room={{ ...room, members: ['lead', 'helper'] }} onClose={vi.fn()} />,
  )
  await waitFor(() => expect(box('checkbox', 'helper')).toBeDefined())
  expect(box('checkbox', 'helper').disabled).toBe(false)
})

test('a new task starts with an agent that can take it; an old one can’t be given to it', async () => {
  stub()
  const { unmount } = renderInRoom(
    <NewTaskDialog agents={roster} rooms={[room]} onClose={vi.fn()} onCreated={vi.fn()} />,
  )
  expect(screen.getByLabelText<HTMLSelectElement>('Who does it').value).toBe('lead')
  expect(option('helper').disabled).toBe(true)
  expect(option('helper').textContent).toBe(`helper · ${DIRECT_ONLY}`)
  unmount()
  renderInRoom(
    <TaskEditForm
      agents={roster}
      detail={{ id: 't', title: 'x', body: '', assignee: 'lead' } as never}
      onDone={vi.fn()}
    />,
  )
  expect(option('helper').disabled).toBe(true)
  expect(option('builder').disabled).toBe(false)
})

test('a workflow step and a shared folder don’t take it', async () => {
  stub()
  const node = {
    id: 'work',
    kind: 'agent',
    label: 'Work',
    agentId: '',
    instruction: '',
    retries: 0,
    onFailure: 'fail_run',
  } as AgentNode
  const { unmount } = renderInRoom(
    <NodeAgentSettings
      draft={{ name: 'x', description: '', inputs: [], nodes: [node], edges: [] }}
      node={node}
      agents={roster}
      commit={vi.fn()}
      patch={vi.fn()}
      issueFor={() => false}
    />,
  )
  expect(option('helper').disabled).toBe(true)
  expect(option('helper').textContent).toContain(`(${DIRECT_ONLY})`)
  unmount()
  renderInRoom(<BoldWorkspaces agents={roster} rooms={[]} />)
  const card = await screen.findByRole('region', { name: 'feed' })
  fireEvent.click(within(card).getByRole('button', { name: 'Change feed' }))
  const chip = within(card).getByRole('button', { name: new RegExp(`helper.*${DIRECT_ONLY}`) })
  expect(chip.hasAttribute('disabled')).toBe(true)
})

test.each(['add', 'lead'])('/%s says that it can’t join a room, and asks nothing', async (name) => {
  const fetched = vi.fn()
  vi.stubGlobal('fetch', fetched)
  const context: TopicCommandContext = {
    room,
    agents: roster,
    turnedOff: new Map(),
    jobs: [],
    current: undefined,
    workspaces: [],
    queryClient: new QueryClient(),
    pick: vi.fn(),
    say: vi.fn(),
  }
  await expect(runTopicCommand(name, '@helper', context, undefined)).rejects.toThrow(
    `can’t join a room. ${DIRECT_ONLY}.`,
  )
  expect(fetched).not.toHaveBeenCalled()
  fireEvent.blur(document.body)
})
