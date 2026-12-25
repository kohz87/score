import type { ChatgptSearchState, WebSearchChoice, WebSearchSetting } from '@score/contract'
import { useQueryClient, type QueryClient } from '@tanstack/react-query'
import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { disposeRoomTest, renderInRoom } from '../room/room-test-utils.tsx'
import { button, refusal, serve, services } from './providers-test-utils.tsx'
import { webSearchQuery } from './web-search-queries.ts'
import { WebSearchCard } from './WebSearchCard.tsx'

// Codex in Settings › Connections, "Web search" (RT.R3-30).

afterEach(() => {
  disposeRoomTest()
  vi.unstubAllGlobals()
})
const one = { id: 'anthropic', label: 'My anthropic', cost: 'About 1 cent.' }
const CHOICE = { use: 'service', service: 'chatgpt' } as const

function open(first: ChatgptSearchState, over: Partial<WebSearchSetting> = {}) {
  const has = (state: ChatgptSearchState) => services({}, {}, state)
  let now: WebSearchSetting = {
    ...{ choice: { use: 'auto' }, now: one, model: 'small', connections: [one] },
    ...{ services: has(first), ...over },
  }
  let wait = () => Promise.resolve()
  const server = serve({
    'GET settings/web-search': async () => {
      await wait()
      return Response.json(now)
    },
    'GET model-providers/anthropic/models': () => Response.json({ items: [] }),
    'PUT settings/web-search': (body) => {
      if (now.services.chatgpt.state !== 'ready') return refusal('service_missing', 422)
      const { label, cost } = now.services.chatgpt
      now = {
        ...{ ...now, choice: body as WebSearchChoice, model: null },
        now: { id: 'chatgpt', label, cost },
      }
      return Response.json(now)
    },
  })
  let client!: QueryClient
  function Probe() {
    client = useQueryClient()
    return <WebSearchCard />
  }
  renderInRoom(<Probe />)
  return {
    hold: (until: () => Promise<void>) => void (wait = until),
    client,
    looks: () => server.by('GET').filter(({ path }) => path === 'settings/web-search').length,
    changes: () => server.by('PUT').map(({ body }) => body),
    become: (state: ChatgptSearchState) => (now = { ...now, services: has(state) }),
  }
}
const through = () => screen.findByLabelText<HTMLSelectElement>('Search through')
const pick = async () => fireEvent.change(await through(), { target: { value: 'service:chatgpt' } })

test('ready: one choice, with what it costs, where the words go, and no model to choose', async () => {
  const { changes } = open('ready')
  await pick()
  expect(await screen.findByText(/^Uses your ChatGPT plan\..*never as money/)).toBeDefined()
  expect(screen.getByText(/go to Codex on this computer and from there to OpenAI/)).toBeDefined()
  expect(screen.queryByText(/reads the pages it finds by itself/)).toBeNull()
  expect(screen.queryByLabelText('Model that searches')).toBeNull()
  expect(changes()).toEqual([CHOICE])
})

test('signed out: the list says so, picking it changes nothing yet, and once signed in “Check again” turns it on', async () => {
  const { changes, become, looks } = open('signed_out')
  expect([...(await through()).options].map(({ text }) => text)).toContain(
    'Codex (your ChatGPT plan), not ready yet',
  )
  await pick()
  expect(screen.getByRole('status').textContent).toMatch(/isn’t signed in\. Sign in with ChatGPT/)
  expect(screen.getByRole('link', { name: 'Engines, on this page' }).getAttribute('href')).toBe(
    '#bold-engines-title',
  )
  expect(
    screen.getByText(/It isn’t used yet: until it can search, My anthropic does/),
  ).toBeDefined()
  const before = looks()
  fireEvent.click(button('Check again'))
  await waitFor(() => {
    expect(looks()).toBe(before + 1)
    expect(button('Check again').disabled).toBe(false)
  })
  expect(changes()).toEqual([])

  become('ready')
  fireEvent.click(button('Check again'))
  await waitFor(() => expect(changes()).toEqual([CHOICE]))
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Check again' })).toBeNull())
})

test('the page hears by itself that it is ready: nothing is turned on until a person says so', async () => {
  const { changes, become, client } = open('signed_out')
  await pick()
  become('ready')
  await act(() => client.invalidateQueries({ queryKey: webSearchQuery.queryKey }))
  expect(await screen.findByText('Codex can search now.')).toBeDefined()
  expect(changes()).toEqual([])
  fireEvent.click(button('Use Codex'))
  await waitFor(() => expect(changes()).toEqual([CHOICE]))
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Use Codex' })).toBeNull())
})

test('while a look is on its way nothing else can be picked, so it can’t overrule a newer choice', async () => {
  let answer: (() => void) | null = null
  const { changes, become, hold } = open('signed_out')
  await pick()
  hold(() => new Promise<void>((resolve) => (answer = resolve)))
  become('ready')
  fireEvent.click(button('Check again'))
  await waitFor(() => expect(answer).not.toBeNull())
  expect((await through()).disabled).toBe(true)
  expect(changes()).toEqual([])
  answer!()
  await waitFor(() => expect(changes()).toEqual([CHOICE]))
  await waitFor(() =>
    expect(screen.getByLabelText<HTMLSelectElement>('Search through').disabled).toBe(false),
  )
})

test.each<[ChatgptSearchState, RegExp]>([
  ['not_installed', /isn’t installed/],
  ['too_old', /too old.*Update it/],
  ['cant_limit', /can’t be limited to searching/],
  ['other_sign_in', /could cost money.*codex logout/],
  ['unknown', /didn’t say/],
])('chosen before and now %s: it is off and says why', async (state, words) => {
  open(state, { choice: CHOICE, now: null, model: null, connections: [] })
  expect((await through()).value).toBe('service:chatgpt')
  expect(screen.getByRole('status').textContent).toMatch(words)
  expect(screen.getByText('Off: Codex (your ChatGPT plan) can’t search yet.')).toBeDefined()
})
