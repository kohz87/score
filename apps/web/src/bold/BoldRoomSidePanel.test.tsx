import { cleanup, render, screen } from '@testing-library/react'
import { createRef, type ComponentProps } from 'react'
import { MemoryRouter } from 'react-router'
import { afterEach, expect, test, vi } from 'vitest'
import { BoldRoomSidePanel } from './BoldRoomSidePanel.tsx'
import type { ChatSource } from './chats/ChatSteps.tsx'
import { agents } from './room/room-test-utils.tsx'

vi.mock('./chats/ChatSteps.tsx', () => ({
  StepCount: ({ source }: { source: ChatSource }) => <i data-testid="counter">{source.roomId}</i>,
  ChatActivity: ({ source }: { source: ChatSource }) => (
    <i data-testid="activity">{source.roomId}</i>
  ),
}))
vi.mock('./chats/PanelResults.tsx', () => ({ PanelResults: () => null }))
// It has tests of its own, and needs the server too.
vi.mock('./running/RunningWindow.tsx', () => ({ RunningWindow: () => null }))
const read = vi.hoisted(() => [] as (string | null)[])
vi.mock('./work-status/StepsWindow.tsx', () => ({
  StepsWindow: ({ roomId }: { roomId: string | null }) => void read.push(roomId),
}))
vi.mock('./work-status/work-queries.ts', () => ({
  useChatOpened: (roomId: string | null) => void read.push(roomId),
  useChatWork: () => null,
}))
vi.mock('./goal/use-room-goal.tsx', () => ({
  useGoalChat: () => ({ roomId: null, jobId: null, isStarted: false }),
}))
// What the chat made has tests of its own; here it must not need a server.
vi.mock('./chats/chat-results-queries.ts', () => ({
  useChatResults: () => ({ jobs: [], pending: false, failed: false, more: false }),
}))

afterEach(cleanup)

type Props = ComponentProps<typeof BoldRoomSidePanel>

const panel = (part: Partial<Props>) =>
  render(
    <BoldRoomSidePanel
      {...({
        directMode: false,
        agents,
        chatId: null,
        phone: false,
        sheet: false,
        sheetOpen: false,
        mode: 'open',
        width: 400,
        sideRef: createRef(),
        phoneCloseRef: createRef(),
        needsRef: () => undefined,
        shownMode: 'results',
        label: 'Info',
        openGroup: { id: 'room-1', members: [] },
        openGroupJobs: [],
        everyoneOpen: false,
        topicsLanding: 0,
        elsewhere: null,
        onPick: () => undefined,
        onMode: () => undefined,
        onOpenRow: () => undefined,
        onCloseSheet: () => undefined,
        onNavigate: () => undefined,
        onBroughtIntoJob: () => undefined,
      } as unknown as Props)}
      {...part}
    />,
    { wrapper: MemoryRouter },
  )

// docs/bugs/v2.md: a hidden panel, or a closed sheet, went on counting steps on every streamed word.
test.each<[string, Partial<Props>, number, number]>([
  ['beside the chat', {}, 1, 0],
  ['hidden', { mode: 'hidden' }, 0, 0],
  ['a closed sheet', { sheet: true }, 0, 0],
  ['an open sheet', { sheet: true, sheetOpen: true }, 1, 0],
  ['on Activity, which counts its own rows', { shownMode: 'activity' }, 0, 1],
  ['hidden on Activity', { shownMode: 'activity', mode: 'hidden' }, 0, 0],
])('%s: the messages are read at most once', (_name, part, counters, activity) => {
  panel(part)
  expect(screen.queryAllByTestId('counter')).toHaveLength(counters)
  expect(screen.queryAllByTestId('activity')).toHaveLength(activity)
})

// docs/bugs/v2.md, NEW LW-u-19: the card came, went and came again while a room loaded.
test('the work of a chat is read once it is known which chat it is', () => {
  const group = { id: 'room-1', members: [] } as unknown as Props['openGroup']
  const coders = agents.map((agent) => ({ ...agent, runtime: 'codex' as const }))
  read.length = 0
  panel({ agents: coders, openGroup: group, openGroupJobs: undefined })
  expect(new Set(read)).toEqual(new Set([null]))
  cleanup()
  read.length = 0
  panel({ agents: coders })
  expect(new Set(read)).toEqual(new Set(['room-1']))
})
