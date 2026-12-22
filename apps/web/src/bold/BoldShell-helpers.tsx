import type { AgentSummary } from '@score/contract'
import { QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render } from '@testing-library/react'
import { createMemoryRouter } from 'react-router'
import { afterEach, beforeEach, vi } from 'vitest'
import { App, appRoutes } from '../App.tsx'
import { createQueryClient, StreamContext } from '../data/query-client.ts'
import { immediateFrameScheduler, createStreamQueryRegistry } from '../data/resync.ts'
import { createStreamClient } from '../data/stream.ts'
import { shellFetch } from './BoldShell-fetch.ts'

export const agents: AgentSummary[] = [
  {
    id: 'lead',
    name: 'lead',
    role: 'Leads the team',
    style: { color: '#6B4EFF', shape: 'circle-dot' },
    status: 'idle',
    activity: null,
    model: { id: 'fake-model', label: 'Demo model' },
    served: true,
  },
  {
    id: 'builder',
    name: 'builder',
    role: 'Builds features',
    style: { color: '#19C39A', shape: 'triangle' },
    status: 'working',
    activity: 'Adding feed pagination',
    model: { id: 'fake-model', label: 'Demo model' },
    served: true,
  },
  {
    id: 'reviewer',
    name: 'reviewer',
    role: 'Reviews changes',
    style: { color: '#FFB61E', shape: 'diamond' },
    status: 'waiting',
    activity: null,
    model: { id: 'fake-model', label: 'Demo model' },
    served: true,
  },
  {
    id: 'designer',
    name: 'designer',
    role: 'Designs interfaces',
    style: { color: '#FF6B8A', shape: 'square' },
    status: 'idle',
    activity: null,
    model: { id: 'fake-model', label: 'Demo model' },
    served: true,
  },
]

vi.mock('../notifications/NotificationBridge.tsx', () => ({
  NotificationBridge: () => <span data-testid="notification-bridge" />,
}))
vi.mock('../pwa/UpdateBanner.tsx', () => ({
  UpdateBanner: () => <span data-testid="update-banner" />,
}))

class Source extends EventTarget {
  close() {}
}

export const shellState: {
  phone: boolean
  narrow: boolean
  approvalFixture: boolean
  terminalFixture: { terminal: boolean; terminalUnavailable: string | null } | null
  extraAgents: AgentSummary[]
  teamRoomFixture: unknown
  runJobs: unknown[]
  runSummaries: unknown[]
  resultsFixture: unknown
  workbenchFixture: unknown
} = {
  phone: false,
  narrow: false,
  approvalFixture: false,
  terminalFixture: null,
  extraAgents: [],
  teamRoomFixture: null,
  runJobs: [],
  runSummaries: [],
  resultsFixture: { asOfSeq: 1, items: [], screens: [] },
  workbenchFixture: null,
}

export const disposers: (() => void)[] = []

const PHONE_QUERIES = [
  '(max-width: 600px)',
  '(max-width: 860px)',
  '(max-width: 900px)',
  '(max-width: 1180px)',
]

beforeEach(() => {
  shellState.phone = false
  shellState.narrow = false
  shellState.approvalFixture = false
  shellState.terminalFixture = null
  shellState.extraAgents = []
  shellState.teamRoomFixture = null
  shellState.runJobs = []
  shellState.runSummaries = []
  shellState.resultsFixture = { asOfSeq: 1, items: [], screens: [] }
  shellState.workbenchFixture = null
  window.localStorage.clear()
  window.history.replaceState(null, '', '/')
  vi.stubGlobal(
    'matchMedia',
    (query: string) =>
      ({
        // A phone answers every phone-or-smaller width the shell and the room ask about.
        matches: PHONE_QUERIES.includes(query)
          ? shellState.phone
          : query === '(max-width: 1279px)' && shellState.narrow,
        media: query,
        addEventListener() {},
        removeEventListener() {},
      }) as unknown as MediaQueryList,
  )
  vi.stubGlobal('fetch', vi.fn(shellFetch))
})

afterEach(() => {
  cleanup()
  disposers.splice(0).forEach((dispose) => dispose())
  vi.unstubAllGlobals()
})

function open(
  path: string,
  teamJobs: {
    id: string
    title: string
    state: 'working' | 'waiting_on_you'
    isDefault: boolean
    recipe?: { kind: 'orchestration' | 'workflow'; ref: string }
  }[] = [],
) {
  const queryClient = createQueryClient()
  // The shell reads the team room before deciding between first run and the room. These frame tests start with that
  // read already cached, as it is on a normal navigation inside the app; the first-run spec covers the cold read.
  const teamRoom = {
    room: {
      id: 'team-room',
      name: 'Team room',
      kind: 'room',
      leadAgentId: 'lead',
      members: agents.map((agent) => agent.id),
      unread: 0,
      activeAgents: [],
      channels: [],
      role: 'team',
      routing: 'exchanges',
    },
    jobs: teamJobs.map((job) => ({
      roomId: 'team-room',
      holderAgentId: 'lead',
      exchangeBudget: 8,
      jobTurnLimit: 40,
      unread: 0,
      activeAgents: [],
      lastMessageAt: null,
      messageCount: 0,
      summary: null,
      source: null,
      reportBack: null,
      spendCapUsd: null,
      recipe: null,
      createdAt: '2026-10-24T09:00:00.000Z',
      updatedAt: '2026-10-24T09:00:00.000Z',
      ...job,
    })),
  }
  if (shellState.approvalFixture || shellState.runJobs.length > 0)
    shellState.teamRoomFixture = teamRoom
  queryClient.setQueryData(['bold', 'team-room', null], { asOfSeq: 1, data: teamRoom })
  const client = createStreamClient({ EventSourceImpl: Source as never })
  const queries = createStreamQueryRegistry(queryClient, client, immediateFrameScheduler)
  const router = createMemoryRouter(appRoutes, { initialEntries: [path] })
  disposers.push(() => {
    router.dispose()
    queries.dispose()
    client.close()
    queryClient.clear()
  })
  render(
    <QueryClientProvider client={queryClient}>
      <StreamContext value={{ client, queries }}>
        <App router={router} />
      </StreamContext>
    </QueryClientProvider>,
  )
  return router
}

export { open }
