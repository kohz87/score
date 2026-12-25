import type { SearxngTest, WebSearchChoice, WebSearchSetting } from '@score/contract'
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { disposeRoomTest, renderInRoom } from '../room/room-test-utils.tsx'
import { button, field, refusal, serve, services } from './providers-test-utils.tsx'
import { WebSearchCard } from './WebSearchCard.tsx'

// Tavily and SearXNG in Settings › Connections, "Web search" (RT.R3-14).

afterEach(() => {
  disposeRoomTest()
  vi.unstubAllGlobals()
})
const KEY = 'tvly-typed-by-a-person-01'
const PASSWORD = 'typed-password-0002'
const one = { id: 'anthropic', label: 'My anthropic', cost: 'About 1 cent.' }

/** A made-up server that keeps the setting as the real one does. */
function open(over: Partial<WebSearchSetting> = {}, more: Parameters<typeof serve>[0] = {}) {
  let results: SearxngTest['result'][] = ['works']
  let now: WebSearchSetting = {
    ...{ choice: { use: 'auto' }, now: one, model: 'small', connections: [one] },
    ...{ services: services(), ...over },
  }
  const answer = (next: Partial<WebSearchSetting>) => Response.json((now = { ...now, ...next }))
  const server = serve({
    'GET settings/web-search': () => Response.json(now),
    'GET model-providers/anthropic/models': () => Response.json({ items: [] }),
    'GET model-providers/key-readers': () => Response.json({ items: [] }),
    'PUT settings/web-search': (body) => {
      const choice = body as WebSearchChoice
      if (choice.use !== 'service') return answer({ choice, now: null, model: null })
      const { label, cost } = now.services[choice.service]
      return answer({ choice, now: { id: choice.service, label, cost }, model: null })
    },
    'PUT settings/web-search/tavily/key': () =>
      answer({ services: { ...now.services, ...services({ last4: 'n-01' }) } }),
    'DELETE settings/web-search/tavily/key': () => answer({ services: services(), now: null }),
    'PUT settings/web-search/searxng': (body) => {
      const { address, local } = body as { address: string; local: boolean }
      return answer({ services: services({}, { address: address.replace(/\/$/, ''), local }) })
    },
    'DELETE settings/web-search/searxng': () => answer({ services: services(), now: null }),
    'POST settings/web-search/searxng/test': () => Response.json({ result: results.shift() }),
    ...more,
  })
  const { container } = renderInRoom(<WebSearchCard />)
  return {
    ...server,
    container,
    answers: (...next: SearxngTest['result'][]) => void (results = next),
    changes: () => server.sent.filter(({ method }) => method !== 'GET'),
  }
}
const through = () => screen.findByLabelText<HTMLSelectElement>('Search through')
const pick = async (value: string) => fireEvent.change(await through(), { target: { value } })
const type = (name: string, value: string) => fireEvent.change(field(name), { target: { value } })

test('the list has the connections, the services and Off, and says what works with what', async () => {
  open()
  expect([...(await through()).options].map(({ text }) => text)).toEqual([
    ...[
      'My anthropic',
      'Codex (your ChatGPT plan), not ready yet',
      'Tavily',
      'SearXNG on your own server',
      'Off',
    ],
  ])
  expect(
    screen.getByText(/A ChatGPT plan searches through Codex; a Claude plan can’t/),
  ).toBeDefined()
  expect(screen.getByText(/agent on a local model can search/)).toBeDefined()
})

test('Tavily: picked it asks for a key, and only a saved key makes it the one that searches', async () => {
  const { changes, container } = open()
  await pick('service:tavily')
  expect(screen.getByText(/until it can search, My anthropic does/)).toBeDefined()
  expect(screen.queryByLabelText('Model that searches')).toBeNull()
  expect(changes()).toEqual([])

  const form = screen.getByRole('form', { name: 'Key for Tavily' })
  expect(form.dataset['protected']).toBe('block')
  await within(form).findByText(/./, { selector: '.bold-key-readers p:not([role])' })
  type('API key', KEY)
  type('Security password', PASSWORD)
  fireEvent.click(button('Save key'))
  expect(await screen.findByText('Key …n-01')).toBeDefined()
  expect(await screen.findByText(/Each one counts at that price/)).toBeDefined()
  expect(changes().map(({ method, path, body }) => [method, path, body])).toEqual([
    ['PUT', 'settings/web-search/tavily/key', { key: KEY, password: PASSWORD, acceptReaders: [] }],
    ['PUT', 'settings/web-search', { use: 'service', service: 'tavily' }],
  ])
  expect((await through()).value).toBe('service:tavily')
  expect(container.innerHTML).not.toContain(KEY)

  fireEvent.click(button('Change or remove key'))
  type('Security password', PASSWORD)
  fireEvent.click(button('Remove this key'))
  expect(await screen.findByText('Key removed.')).toBeDefined()
  expect(await screen.findByText('Off: Tavily needs a key.')).toBeDefined()
  expect(screen.getByRole('button', { name: 'Add key' })).toBeDefined()
})

test('leaving a service that was only picked changes nothing', async () => {
  const { changes } = open()
  await pick('service:tavily')
  fireEvent.click(button('Cancel'))
  expect((await through()).value).toBe('anthropic')
  expect(changes()).toEqual([])
})

test('SearXNG: saved, tested, and used once a search there worked', async () => {
  const { changes, answers } = open()
  answers('json_off', 'works')
  await pick('service:searxng')
  expect(screen.queryByRole('note')).toBeNull()
  type('Address of your SearXNG', 'http://192.168.1.20:8888/')
  expect(screen.getByRole('note').textContent).toMatch(/cross the network unprotected/)
  // This computer itself: nothing crosses a network.
  type('Address of your SearXNG', 'http://localhost:8888/')
  expect(screen.queryByRole('note')).toBeNull()
  fireEvent.click(button('Save and test'))
  const alert = await screen.findByRole('alert')
  expect(alert.textContent).toMatch(/JSON isn’t switched on/)
  expect(alert.querySelector('pre')?.textContent).toBe(
    'search:\n  formats:\n    - html\n    - json',
  )
  expect(screen.getByText(/until it can search, My anthropic does/)).toBeDefined()
  expect(field('Address of your SearXNG').value).toBe('http://localhost:8888')
  fireEvent.click(button('Test'))
  expect(await screen.findByText('It works.')).toBeDefined()
  await waitFor(() =>
    expect(changes().map(({ method, path }) => `${method} ${path}`)).toEqual([
      'PUT settings/web-search/searxng',
      'POST settings/web-search/searxng/test',
      'POST settings/web-search/searxng/test',
      'PUT settings/web-search',
    ]),
  )
  expect(
    await screen.findByText(/go to your SearXNG, which asks other search engines/),
  ).toBeDefined()
  fireEvent.click(button('Remove address'))
  expect(
    await screen.findByText('Off: SearXNG on your own server needs its address.'),
  ).toBeDefined()
})

test('each answer of the test has its own sentence', async () => {
  const { answers } = open({ services: services({}, { address: 'http://a.lan', local: true }) })
  await pick('service:searxng')
  for (const [result, words] of [
    ['no_answer', /No answer/],
    ['not_searxng', /isn’t SearXNG/],
    ['moved', /points somewhere else/],
    ['sign_in', /asks for a sign-in/],
    ['busy', /limiting searches/],
    ['trouble', /error of its own/],
  ] as const) {
    answers(result)
    fireEvent.click(await screen.findByRole('button', { name: 'Test' }))
    await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(words))
  }
})

test('an address that is refused is said there, and nothing is tested', async () => {
  const words = 'The address must start with https://.'
  const { changes } = open(
    {},
    { 'PUT settings/web-search/searxng': () => refusal('bad_address', 422, undefined, words) },
  )
  await pick('service:searxng')
  type('Address of your SearXNG', 'http://search.example')
  fireEvent.click(screen.getByRole('checkbox', { name: /runs on this computer/ }))
  await act(async () => void fireEvent.click(button('Save and test')))
  expect((await screen.findByRole('alert')).textContent).toBe(words)
  expect(changes()).toMatchObject([{ body: { address: 'http://search.example', local: false } }])
})
