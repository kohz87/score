import type { AgentSummary } from '@score/contract'
import { QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen } from '@testing-library/react'
import { createMemoryRouter } from 'react-router'
import { afterEach, beforeEach, vi } from 'vitest'
import { App, appRoutes } from '../../App.tsx'
import { resetInfoFolds } from './info-test-utils.ts'
import { createQueryClient, StreamContext } from '../../data/query-client.ts'
import { createStreamQueryRegistry, immediateFrameScheduler } from '../../data/resync.ts'
import { createStreamClient } from '../../data/stream.ts'

const agent = (id: string, status: AgentSummary['status'], color: string): AgentSummary => ({
  id,
  name: id,
  role: '',
  style: { color, shape: 'triangle' },
  status,
  activity: null,
  model: { id: 'm', label: 'Demo' },
  served: true,
})
const agents = [
  agent('lead', 'idle', '#6B4EFF'),
  agent('builder', 'working', '#19C39A'),
  agent('reviewer', 'waiting', '#FFB61E'),
]

const room = (id: string, name: string, extra: object = {}) => ({
  id,
  name,
  kind: 'room',
  leadAgentId: 'lead',
  members: ['lead', 'builder'],
  unread: 0,
  activeAgents: [],
  channels: [],
  routing: 'exchanges',
  ...extra,
})
const teamRoom = room('team-room', 'Team room', {
  role: 'team',
  everyone: true,
  members: ['lead', 'builder', 'reviewer'],
})
const feedBase = room('feed', 'Feed crew', { workspaceId: 'ws1', unread: 2 })
const feedRoomNow = () => ({ ...feedBase, archived: chatsState.archived })
const directBuilder = room('d-builder', 'builder', {
  kind: 'direct',
  role: 'direct',
  leadAgentId: null,
  members: ['builder'],
})
const job = (id: string, roomId: string, title: string, state: string, updatedAt: string) => ({
  id,
  roomId,
  title,
  state,
  isDefault: false,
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
  createdAt: '2026-11-01T09:00:00.000Z',
  updatedAt,
})
const jobs: Record<string, ReturnType<typeof job>[]> = {
  'team-room': [job('j-old', 'team-room', 'Morning plan', 'done', '2026-11-01T09:00:00.000Z')],
  feed: [
    job('j-feed', 'feed', 'Swap polling for a socket', 'working', '2026-11-03T09:00:00.000Z'),
    job('j-page', 'feed', 'Feed pagination', 'done', '2026-11-02T09:00:00.000Z'),
  ],
}

/** The window's width, as the media queries see it; `archived` archives the feed room. */
export const chatsState = { width: 1440, archived: false }
const disposers: (() => void)[] = []

beforeEach(() => {
  chatsState.width = 1440
  chatsState.archived = false
  window.localStorage.clear()
  // Room for the list, the chat column and the panel side by side; jsdom's own 1024px has not.
  vi.stubGlobal('innerWidth', 1440)
  vi.stubGlobal(
    'matchMedia',
    (query: string) =>
      ({
        matches: chatsState.width <= Number(/max-width: (\d+)px/.exec(query)?.[1] ?? 0),
        media: query,
        addEventListener() {},
        removeEventListener() {},
      }) as unknown as MediaQueryList,
  )
  vi.stubGlobal(
    'fetch',
    vi.fn((input: RequestInfo | URL) => {
      const url = new URL(String(input), 'http://x')
      const path = url.pathname
      if (path === '/api/agents')
        return Promise.resolve(Response.json({ asOfSeq: 1, items: agents }))
      if (path === '/api/rooms')
        return Promise.resolve(
          Response.json({
            asOfSeq: 1,
            rooms: [feedRoomNow()],
            directs: [directBuilder],
            projects: [],
          }),
        )
      if (path === '/api/team-rooms')
        return Promise.resolve(Response.json({ asOfSeq: 1, items: [teamRoom] }))
      if (path === '/api/team-room')
        return Promise.resolve(
          Response.json({ asOfSeq: 1, room: teamRoom, jobs: jobs['team-room'] }),
        )
      if (path === '/api/agents/builder/direct')
        return Promise.resolve(
          Response.json({
            asOfSeq: 1,
            room: { ...directBuilder, leadAgentId: 'builder' },
            chats: [
              {
                ...job(
                  'c-builder',
                  'd-builder',
                  'Sockets or polling',
                  'working',
                  '2026-10-24T11:12:00.000Z',
                ),
                lastMessageAt: '2026-10-24T11:14:00.000Z',
                messageCount: 2,
              },
            ],
          }),
        )
      if (path === '/api/workspaces')
        return Promise.resolve(
          Response.json({
            workspaces: [
              {
                id: 'ws1',
                name: 'activity-feed',
                path: '/code/feed',
                agentIds: [],
                roomIds: ['feed'],
              },
            ],
          }),
        )
      if (path === '/api/jobs')
        return Promise.resolve(
          Response.json({
            asOfSeq: 1,
            rooms: ['team-room', 'feed', directBuilder.id],
            items: Object.values(jobs).flat(),
          }),
        )
      const jobsOf = /^\/api\/rooms\/([^/]+)\/jobs$/.exec(path)
      if (jobsOf)
        return Promise.resolve(
          Response.json({ asOfSeq: 1, items: jobs[jobsOf[1]!] ?? [], nextCursor: null }),
        )
      const feed = /^\/api\/rooms\/([^/]+)$/.exec(path)
      if (feed && feed[1] === 'feed')
        return Promise.resolve(Response.json({ asOfSeq: 1, room: feedRoomNow() }))
      if (path.endsWith('/messages'))
        return Promise.resolve(
          Response.json({ asOfSeq: 1, items: [], nextCursor: null, jobId: null }),
        )
      return Promise.resolve(
        Response.json({ asOfSeq: 0, items: [], rooms: [], directs: [], projects: [] }),
      )
    }),
  )
})

afterEach(() => {
  resetInfoFolds()
  cleanup()
  disposers.splice(0).forEach((dispose) => dispose())
  vi.unstubAllGlobals()
})

class Source extends EventTarget {
  close() {}
}

export function open(path: string) {
  const queryClient = createQueryClient()
  const client = createStreamClient({ EventSourceImpl: Source as never })
  const queries = createStreamQueryRegistry(queryClient, client, immediateFrameScheduler)
  const router = createMemoryRouter(appRoutes, { initialEntries: [path] })
  const dispose = () => {
    view.unmount()
    router.dispose()
    queries.dispose()
    client.close()
    queryClient.clear()
  }
  const view = render(
    <QueryClientProvider client={queryClient}>
      <StreamContext value={{ client, queries }}>
        <App router={router} />
      </StreamContext>
    </QueryClientProvider>,
  )
  let done = false
  const once = () => {
    if (done) return
    done = true
    dispose()
  }
  disposers.push(once)
  return {
    router,
    get state() {
      return router.state
    },
    dispose: once,
  }
}

export const list = () => screen.findByRole('complementary', { name: 'Chats' })
