import { QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { createQueryClient, StreamContext } from '../data/query-client.ts'
import { createStreamQueryRegistry } from '../data/resync.ts'
import { createStreamClient } from '../data/stream.ts'
import { BoldScreensPage } from './BoldScreens.tsx'

class Source extends EventTarget {
  close() {}
}

const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status })
const agent = (id: string, color: string, shape: string) => ({
  id,
  name: id,
  role: '',
  style: { color, shape },
  status: 'idle',
  activity: null,
  model: null,
  served: true,
})
const agents = [
  agent('builder', '#19C39A', 'square'),
  agent('reviewer', '#FFB61E', 'triangle'),
  agent('lead', '#6B4EFF', 'hexagon'),
  agent('designer', '#F28AC0', 'diamond'),
  agent('scout', '#4FC8D1', 'circle-dot'),
]
const item = (id: string, patch: Record<string, unknown> = {}) => ({
  agent: agents.find((entry) => entry.id === id),
  thumbnail: null,
  status: `${id} is doing things`,
  live: false,
  surface: null,
  ...patch,
})

let overview: unknown[]
let overviewFails = false
let bots: Record<string, unknown>
let agentList: unknown[]
let steps: Record<string, unknown[]>
let stepReads: string[]
const disposers: (() => void)[] = []

beforeEach(() => {
  overview = []
  overviewFails = false
  bots = {}
  agentList = agents
  steps = {}
  stepReads = []
  vi.stubGlobal(
    'fetch',
    vi.fn((input: RequestInfo | URL) => {
      const url = String(input)
      if (url === '/api/agents') return Promise.resolve(json({ asOfSeq: 1, items: agentList }))
      if (url === '/api/watch/overview')
        return Promise.resolve(
          overviewFails
            ? json({ error: { code: 'internal', message: 'no' } }, 500)
            : json({ items: overview }),
        )
      const watched = /^\/api\/agents\/([^/]+)\/watch\?limit=30$/.exec(url)?.[1]
      if (watched) {
        stepReads.push(watched)
        return Promise.resolve(
          json({
            asOfSeq: 1,
            agent: agents.find((entry) => entry.id === watched),
            sessionId: null,
            live: false,
            frames: steps[watched] ?? [],
            markers: [],
            gaps: [],
          }),
        )
      }
      const id = /^\/api\/agents\/([^/]+)\/bot-screen$/.exec(url)?.[1]
      if (id && bots[id] === 'pending') return new Promise<Response>(() => undefined)
      if (id) return Promise.resolve(json(bots[id] ?? { state: 'off' }))
      return Promise.resolve(json({ error: { code: 'not_found', message: 'none' } }, 404))
    }),
  )
})

afterEach(() => {
  cleanup()
  disposers.splice(0).forEach((dispose) => dispose())
  vi.unstubAllGlobals()
})

function mount() {
  const queryClient = createQueryClient()
  const client = createStreamClient({ EventSourceImpl: Source })
  const queries = createStreamQueryRegistry(queryClient, client)
  disposers.push(() => {
    queries.dispose()
    client.close()
    queryClient.clear()
  })
  const router = createMemoryRouter(
    [
      { path: '/b/screens', Component: BoldScreensPage },
      { path: '*', element: <p>elsewhere</p> },
    ],
    { initialEntries: ['/b/screens'] },
  )
  render(
    <QueryClientProvider client={queryClient}>
      <StreamContext value={{ client, queries }}>
        <RouterProvider router={router} />
      </StreamContext>
    </QueryClientProvider>,
  )
}

const card = (name: string) =>
  screen.findByRole('link', { name: new RegExp(`^${name}, .*Open screen$`) })

const step = (agentId: string, body: Record<string, unknown>) => ({
  seq: 7,
  at: '2026-10-24T09:08:00.000Z',
  agentId,
  runId: null,
  caption: 'Did it',
  ...body,
})

test('a card per desktop with its line; the whole card opens the screen', async () => {
  overview = agents.map((entry) => item(entry.id, { surface: 'terminal' }))
  mount()
  for (const entry of agents) {
    const link = await card(entry.id)
    const view = within(link)
    expect(view.getByText(`${entry.id}’s desktop`)).toBeDefined()
    expect(view.getByText(`Terminal · ${entry.id} is doing things`)).toBeDefined()
    expect(link.getAttribute('href')).toBe(`/b/screen/${entry.id}`)
    expect(view.getByText('idle')).toBeDefined()
  }
})

test('an agent that never opened anything has no empty box: a line names it and leads to its page', async () => {
  overview = [item('builder', { surface: 'terminal' }), item('lead')]
  agentList = [agents[0], agents[2]]
  mount()
  await card('builder')
  expect(screen.queryByRole('link', { name: /^lead, / })).toBeNull()
  const link = screen.getByRole('link', { name: 'lead' })
  expect(link.getAttribute('href')).toBe('/b/screen/lead')
  expect(link.closest('p')!.textContent).toMatch(/^No desktop yet: lead\. /)
})

test('the shared browser and this computer are there and say truly that they are off', async () => {
  mount()
  const computer = await screen.findByRole('link', { name: /^This computer, off/ })
  expect(computer.getAttribute('href')).toBe('/b/settings/computer')
  expect(within(computer).getByText('off')).toBeDefined()
  expect(within(computer).getByText('Off. Agents can’t use your own desktop yet.')).toBeDefined()
  const browser = screen.getByText('Shared browser').closest('.bold-sc-card')!
  expect(browser.querySelector('.bold-sc-chip')!.textContent).toBe('off')
  // Nothing to press while it doesn't exist.
  expect(browser.closest('a, button')).toBeNull()
})

test('a running desktop shows its frame and the live chip, and reads no steps for it', async () => {
  overview = [item('builder')]
  bots = { builder: { state: 'running', width: 1280, height: 800, frameSeq: 4 } }
  mount()
  const view = within(await card('builder'))
  const img = await view.findByAltText('builder’s desktop, live')
  expect(img.getAttribute('src')).toBe('/api/agents/builder/bot-screen/frame?seq=4')
  expect(view.getByText('live')).toBeDefined()
  expect(stepReads).toEqual([])
})

test('a held desktop shows no picture, the protected badge and the hidden line', async () => {
  overview = [item('reviewer', { thumbnail: '/api/media/secret' })]
  bots = { reviewer: { state: 'human' } }
  mount()
  const view = within(await card('reviewer'))
  const badge = await view.findByText('Someone has control')
  expect(badge.getAttribute('data-protected')).toBe('inline-flex')
  expect(
    view.getByText('Someone has taken over this desktop. Score hides it while they work.'),
  ).toBeDefined()
  expect(view.queryByRole('img')).toBeNull()
  expect(document.querySelector('img[src="/api/media/secret"]')).toBeNull()
  expect(stepReads).toEqual([])
})

test('without a running desktop the card draws the last recorded step, and only its own words', async () => {
  overview = [
    item('builder', { live: true, surface: 'browser' }),
    item('reviewer', { live: true, surface: 'terminal' }),
  ]
  steps = {
    builder: [
      step('builder', {
        surface: 'browser',
        browser: { url: 'http://localhost:5173/', title: 'Feed', imageUrl: '/api/media/shot' },
      }),
    ],
    reviewer: [
      step('reviewer', {
        surface: 'terminal',
        terminal: { cwd: '~', command: 'git status', output: 'clean\n', status: 'ok' },
      }),
    ],
  }
  mount()
  const shot = await card('builder')
  expect(within(shot).getByText('live')).toBeDefined()
  await vi.waitFor(() =>
    expect(document.querySelector('img[src="/api/media/shot"]')).not.toBeNull(),
  )
  const drawn = await card('reviewer')
  expect(within(drawn).getByText('Terminal · reviewer is doing things')).toBeDefined()
  expect(drawn.querySelector('.bold-desk-text')!.textContent).toBe('$ git status\nclean')
})

// DT-28: the card said "Browser" once the desktop was removed, for the agent has neither then.
test('the last thing done on a Linux desktop is named by it, whatever screen the agent has now', async () => {
  overview = [
    item('builder', { surface: 'browser', desktop: true }),
    item('reviewer', { surface: 'browser' }),
  ]
  mount()
  expect((await card('builder')).textContent).toContain('Desktop · builder is doing things')
  expect((await card('reviewer')).textContent).toContain('Browser · reviewer is doing things')
})

test('the overview failing says so but the cards still render', async () => {
  overviewFails = true
  mount()
  expect(await screen.findByText(/can’t read what the agents are doing/)).toBeDefined()
  expect(await card('builder')).toBeDefined()
})

test('no agents shows the empty line', async () => {
  agentList = []
  mount()
  expect(await screen.findByText('No agents yet.')).toBeDefined()
})

// Review (3.18.0): until a desktop's state is known, a person may be using it.
test('no picture of any kind while the desktop’s state is still unknown', async () => {
  overview = [item('builder', { thumbnail: '/api/media/shot', live: true, surface: 'browser' })]
  bots = { builder: 'pending' }
  mount()
  const unknown = within(await card('builder'))
  expect(unknown.getByText('Checking the screen…')).toBeDefined()
  expect(document.querySelector('img[src="/api/media/shot"]')).toBeNull()
  expect(stepReads).toEqual([])
})
