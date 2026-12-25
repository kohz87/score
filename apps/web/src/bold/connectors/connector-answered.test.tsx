import type { McpServer } from '@score/contract'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { serve } from '../providers/providers-test-utils.tsx'
import { agents, disposeRoomTest, renderInRoom } from '../room/room-test-utils.tsx'
import { useConnectors } from './connector-queries.ts'
import { ConnectorPage } from './ConnectorPage.tsx'

// "Questions you have answered for good" on a connector's page (decision 228).

afterEach(() => {
  disposeRoomTest()
  vi.unstubAllGlobals()
})
const gmail = (answered: McpServer['answered']): McpServer => ({
  ...{ id: 'gmail', label: 'Gmail', url: 'https://mail.example.com/mcp', local: false },
  ...{ auth: 'none', headerName: null, hasSecret: false, agentIds: [], tools: [], answered },
})
const KEPT = {
  ...{ id: 'q1', tool: 'trash_thread', answer: 'ALLOW_ONCE', at: '2026-12-25T08:00:00.000Z' },
  words: [
    ['Move <b>this</b>: "', { open: 'what' }, '" from ', { open: 'who 2' }],
    ['**Your** choice'],
    ...[['ALLOW_ONCE'], ['Allow once']],
  ],
}
function openPage(first: McpServer, answers: Parameters<typeof serve>[0]) {
  const calls = serve({ 'GET mcp-servers': () => Response.json({ items: [first] }), ...answers })
  function Page() {
    const { data } = useConnectors()
    return data?.[0] ? <ConnectorPage server={data[0]} agents={agents} onBack={() => {}} /> : null
  }
  renderInRoom(<Page />)
  return calls
}
const TITLE = 'Questions you have answered for good'

test('all the words stand there as letters, with the open places named, and Remove takes it back', async () => {
  let asked = 0
  openPage(gmail([KEPT]), {
    'DELETE mcp-servers/gmail/answered/q1': () => {
      asked += 1
      return Response.json(gmail([]))
    },
  })
  const part = await screen.findByRole('region', { name: TITLE })
  const lines = (of: string) =>
    [...part.querySelectorAll(`${of} p`)].map(({ textContent }) => textContent)
  const first = 'Move <b>this</b>: "the name or subject" from the sender of number 2'
  expect(lines('blockquote')).toEqual([first, 'Your choice', 'Allow once'])
  expect(part.querySelector('blockquote b')).toBeNull()
  expect(part.textContent).toContain('Your answer: Allow once')
  // The exact words, and those that only programs read, are in the closed part.
  const exact = part.querySelector('details')!
  expect(exact.open).toBe(false)
  expect(lines('.bold-connector-exact')).toEqual([
    ...[first, '**Your** choice', 'ALLOW_ONCE', 'Allow once'],
  ])
  expect(exact.textContent).toContain('Tool: trash_thread. Answer: ALLOW_ONCE.')
  fireEvent.click(within(part).getByRole('button', { name: 'Remove' }))
  await waitFor(() => expect(screen.queryByRole('region', { name: TITLE })).toBeNull())
  expect(asked).toBe(1)
})

test('without one the part isn’t there', async () => {
  openPage(gmail([]), {})
  await screen.findByText('mail.example.com', { exact: false })
  expect(screen.queryByRole('region', { name: TITLE })).toBeNull()
})
