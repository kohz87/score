import type { AgentSummary, BotScreenStatus } from '@score/contract'
import { act, screen, within } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { BoldScreensPage } from '../BoldScreens.tsx'
import { refusal, serve } from '../providers/providers-test-utils.tsx'
import { agents, disposeRoomTest, renderInRoom } from '../room/room-test-utils.tsx'

// The cards of Score agents' screens and of the shared browser (RT.R6-9). Hermes' are in BoldScreens.test.tsx.

afterEach(() => {
  disposeRoomTest()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})
const size = { width: 800, height: 600, frameSeq: 4 }
const builder: AgentSummary = { ...agents[1]!, engine: 'score' }

function open(bot: BotScreenStatus, shared: BotScreenStatus | null = null) {
  const server = serve({
    'GET agents': () => Response.json({ asOfSeq: 1, items: [builder] }),
    'GET watch/overview': () =>
      Response.json({
        items: [{ agent: builder, thumbnail: null, status: 'Idle', live: false, surface: null }],
      }),
    'GET agents/builder/bot-screen': () => Response.json(bot),
    'GET agents/builder/watch': () =>
      Response.json({
        ...{ asOfSeq: 1, agent: builder, sessionId: null, live: false },
        ...{ frames: [], markers: [], gaps: [] },
      }),
    'GET settings/shared-browser': () =>
      Response.json({ on: shared !== null, note: 'A note.', readers: [] }),
    'GET shared-browser': () => (shared ? Response.json(shared) : refusal('not_found', 404)),
  })
  renderInRoom(<BoldScreensPage />)
  return server
}

test.each([
  ['off', { state: 'off' }, 'Turns on when builder needs it', 'idle'],
  ['starting', { state: 'off', starting: true }, 'Starting…', 'idle'],
  ['live', { state: 'running', ...size, address: 'https://docs.example/a' }, 'docs.example/a', 'live'], // prettier-ignore
  ['not ready', { state: 'unavailable', why: 'not_ready' }, 'Not ready on this computer', 'idle'],
  ['ended', { state: 'unavailable', why: 'failed' }, 'It ended three times', 'idle'],
] as [string, BotScreenStatus, string, string][])(
  'a Score agent with a screen has a card, %s',
  async (_name, bot, line, chip) => {
    open(bot)
    const card = await screen.findByRole('link', { name: `builder, ${chip}. Open screen` })
    expect(within(card).getByText(line)).toBeDefined()
    expect(card.getAttribute('href')).toBe('/b/screen/builder')
  },
)

test('one whose screen is switched off isn’t listed; a line leads to its switch', async () => {
  open({ state: 'unavailable', why: 'switched_off', reason: 'x' })
  const line = await screen.findByText(/^No screen:/)
  expect(line.textContent).toMatch(/^No screen: builder\. Turn on/)
  expect(within(line).getByRole('link').getAttribute('href')).toBe('/b/agents/builder#agent-screen')
  expect(screen.queryByRole('link', { name: /Open screen$/ })).toBeNull()
})

const agent = { id: 'builder', name: 'builder' }
test.each([
  ['off', null, 'off', 'You and the agents, one browser'],
  ['nobody', { state: 'off' }, 'idle', 'You and the agents, one browser'],
  ['an agent', { state: 'running', ...size, agent, address: 'https://a.example/' }, 'live', 'builder drives · a.example'], // prettier-ignore
  ['a person elsewhere', { state: 'human' }, 'Someone has control', 'You and the agents, one browser'], // prettier-ignore
] as [string, BotScreenStatus | null, string, string][])(
  'the card of the shared browser: %s',
  async (_name, status, chip, line) => {
    open({ state: 'off' }, status)
    const card = await screen.findByRole('link', { name: `Shared browser, ${chip}. Open` })
    expect(card.getAttribute('href')).toBe('/b/screens/shared-browser')
    expect(within(card).getByText(line)).toBeDefined()
    // Who has control can't be hidden by a look.
    if (status?.state === 'human')
      expect(within(card).getByText(chip).getAttribute('data-protected')).toBe('inline-flex')
  },
)

test('a card asks for its screen every 5 seconds, on or off, and reads the switch of the shared one once', async () => {
  vi.useFakeTimers()
  const { sent } = open({ state: 'off' })
  await act(() => vi.advanceTimersByTimeAsync(100))
  const before = sent.length
  await act(() => vi.advanceTimersByTimeAsync(60_000))
  const paths = sent.slice(before).map(({ path }) => path)
  expect(paths.filter((path) => path.endsWith('/bot-screen')).length).toBeLessThanOrEqual(12)
  expect(paths.filter((path) => path.endsWith('shared-browser'))).toEqual([])
})

test.each(['browser', 'desktop'] as const)(
  'a card names what the agent has: a %s',
  async (kind) => {
    open({ state: 'running', ...size, kind })
    const card = await screen.findByRole('link', { name: 'builder, live. Open screen' })
    expect(within(card).getByText(`builder’s ${kind}`)).toBeDefined()
    expect(within(card).getByRole('img').getAttribute('alt')).toBe(`builder’s ${kind}, live`)
  },
)
