import type { AgentDetail, AgentProfile, WebSearchChoice, WebSearchSetting } from '@score/contract'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { WebSearchSwitch } from '../agent-page/WebSearchSwitch.tsx'
import { agents, disposeRoomTest, renderInRoom } from '../room/room-test-utils.tsx'
import { refusal, serve, services } from './providers-test-utils.tsx'
import { WebSearchCard } from './WebSearchCard.tsx'

// "Web search" in Settings › Connections and on an agent's page (RT.R3-13).

afterEach(() => {
  disposeRoomTest()
  vi.unstubAllGlobals()
})
const cent = 'About 1 cent for each search, plus the model.'
const connection = (id: string) => ({ id, label: `My ${id}`, cost: cent })
const setting = (over: Partial<WebSearchSetting> = {}): WebSearchSetting => ({
  ...{ choice: { use: 'auto' }, now: null, model: null, connections: [], services: services() },
  ...over,
})
const one = connection('anthropic')
const on = setting({ now: one, model: 'small', connections: [one] })
function open(now: WebSearchSetting, answers: Parameters<typeof serve>[0] = {}) {
  const server = serve({
    'GET settings/web-search': () => Response.json(now),
    'GET model-providers/anthropic/models': () =>
      Response.json({
        items: ['small', 'large'].map((model) => ({ model, label: model, contextTokens: null })),
      }),
    ...answers,
  })
  renderInRoom(<WebSearchCard />)
  return server
}
const through = () => screen.findByLabelText<HTMLSelectElement>('Search through')

test('on by itself: the page says through whom, with which model and at what cost before any search', async () => {
  open(on)
  expect((await through()).value).toBe('anthropic')
  expect(
    screen.getByText(/About 1 cent for each search, plus the model\. One question may take/),
  ).toBeDefined()
  expect(screen.getByText(/The search words go to My anthropic with your key for it/)).toBeDefined()
  const model = screen.getByLabelText<HTMLSelectElement>('Model that searches')
  await within(model).findByText('large')
  expect([...model.options].map(({ text }) => text)).toEqual([
    'The cheapest: small',
    'small',
    'large',
  ])
})

test('off, a connection and a model are each one choice', async () => {
  const sent: WebSearchChoice[] = []
  open(on, {
    'PUT settings/web-search': (body) => {
      const choice = body as WebSearchChoice
      sent.push(choice)
      return Response.json(
        setting(choice.use === 'on' ? { ...on, choice } : { choice, connections: [one] }),
      )
    },
  })
  await within(await screen.findByLabelText('Model that searches')).findByText('large')
  const pick = async (label: string, value: string) => {
    fireEvent.change(await screen.findByLabelText(label), { target: { value } })
    await waitFor(() =>
      expect(screen.getByLabelText<HTMLSelectElement>(label).disabled).toBe(false),
    )
  }
  await pick('Model that searches', 'large')
  await pick('Model that searches', '')
  await pick('Search through', 'off')
  expect(await screen.findByText('Score’s own agents can’t search the web.')).toBeDefined()
  await pick('Search through', 'anthropic')
  const chosen = { use: 'on', providerId: 'anthropic', model: null }
  expect(sent).toEqual([{ ...chosen, model: 'large' }, chosen, { use: 'off' }, chosen])
})

test('each reason it is off has its own sentence, and a model nobody can price is asked for', async () => {
  const two = [one, connection('openai')]
  const lost = { use: 'on', providerId: 'gone', model: null } as const
  for (const [state, words] of [
    [setting(), /needs a connection to Anthropic or OpenAI with a key/],
    [setting({ connections: two }), /several of your connections can search\. Choose one/],
    [setting({ choice: lost, connections: two }), /is gone or has no usable key/],
    [{ ...on, model: null }, /Choose a model/],
  ] as const) {
    open(state)
    expect(await screen.findByText(words)).toBeDefined()
    disposeRoomTest()
  }
})

test('a choice that is refused is said, and the list is read again', async () => {
  const { by } = open(on, {
    'PUT settings/web-search': () =>
      refusal('provider_missing', 422, undefined, 'Choose a connection.'),
  })
  fireEvent.change(await through(), { target: { value: 'off' } })
  expect((await screen.findByRole('alert')).textContent).toBe('Choose a connection.')
  expect((await through()).value).toBe('anthropic')
  await waitFor(() =>
    expect(by('GET').filter(({ path }) => path.endsWith('web-search'))).toHaveLength(2),
  )
})

test('an agent has a switch of its own, with whom it asks and the cost beside it', async () => {
  const agent = { ...agents[1]!, engine: 'score' } as AgentDetail
  const profile = { webSearch: true } as AgentProfile
  const { by } = serve({
    'GET settings/web-search': () => Response.json(on),
    'PATCH agents/builder/profile': () => refusal('not_paired', 401),
  })
  renderInRoom(<WebSearchSwitch agent={agent} profile={profile} />)
  expect(await screen.findByText(/They go to My anthropic\. About 1 cent/)).toBeDefined()
  const box = screen.getByRole<HTMLInputElement>('switch', { name: 'Web search' })
  expect(box.checked).toBe(true)
  fireEvent.click(box)
  await waitFor(() => expect(by('PATCH').map(({ body }) => body)).toEqual([{ webSearch: false }]))
  disposeRoomTest()

  serve({ 'GET settings/web-search': () => Response.json(setting()) })
  renderInRoom(<WebSearchSwitch agent={agent} profile={profile} />)
  const link = await screen.findByRole<HTMLAnchorElement>('link', {
    name: 'Open Settings › Connections',
  })
  expect(link.getAttribute('href')).toBe('/b/settings/connections')
})
