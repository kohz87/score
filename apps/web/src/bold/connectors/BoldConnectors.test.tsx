import type { AgentSummary, McpServer } from '@score/contract'
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { renderInRoom } from '../room/room-test-utils.tsx'
import { BoldTools } from '../BoldTools.tsx'
import { BoldConnectors } from './BoldConnectors.tsx'

const builder: AgentSummary = {
  id: 'builder',
  name: 'Builder',
  role: 'Builds it',
  style: { color: '#19c39a', shape: 'triangle' },
  status: 'idle',
  activity: null,
  model: { id: 'm-2', label: 'Model Two' },
  served: true,
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const calendar: McpServer = {
  id: 'calendar',
  label: 'Calendar',
  url: 'https://calendar.example.com/mcp',
  local: false,
  auth: 'none',
  headerName: null,
  hasSecret: false,
  agentIds: [],
  tools: [],
}

/** Opens a Hermes tool server's own page from its card. */
async function openServer(name: string) {
  fireEvent.click((await screen.findByText(name)).closest('button')!)
  return screen.findByRole('heading', { name, level: 1 })
}
async function hermesForm() {
  fireEvent.click(await screen.findByRole('button', { name: 'Add your own' }))
  fireEvent.click(screen.getByRole('button', { name: 'Hermes agents' }))
  return screen.getByRole('form', { name: 'Add a tool server' })
}

function mount(page = <BoldConnectors />) {
  const fetch = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), 'http://x')
    if (url.pathname === '/api/agents')
      return Promise.resolve(Response.json({ asOfSeq: 1, items: [builder] }))
    if (url.pathname === '/api/settings/connections')
      return Promise.resolve(
        Response.json({
          toolServers: [
            { id: 'files', label: 'files', status: 'ok', usedBy: 'everyone' },
            { id: 'notes', label: 'notes', status: 'needs_signin', usedBy: ['builder'] },
            { id: 'score', label: 'score', status: 'ok', usedBy: ['builder'] },
          ],
          messaging: [],
        }),
      )
    if (url.pathname === '/api/settings/tool-servers' && init?.method === 'POST')
      return Promise.resolve(
        Response.json({ next: 'run_in_terminal', command: 'hermes mcp add tickets' }),
      )
    if (init?.method === 'DELETE' && url.pathname === '/api/settings/tool-servers/notes')
      return Promise.resolve(new Response(null, { status: 204 }))
    if (url.pathname === '/api/mcp-servers')
      return Promise.resolve(Response.json({ items: [calendar] }))
    if (url.pathname === '/api/triggers') return Promise.resolve(Response.json({ items: [] }))
    return Promise.resolve(
      Response.json({ error: { code: 'not_found', message: 'No' } }, { status: 404 }),
    )
  })
  vi.stubGlobal('fetch', fetch)
  renderInRoom(page, ['/'])
  return fetch
}

test('one grid holds Score’s connectors and Hermes’ servers, marked, with state and who uses them', async () => {
  mount()
  const own = (await screen.findByText('Calendar')).closest('button')!
  expect(own.textContent).toBe('CalendarNot testedcalendar.example.comNo agents yet')
  const files = (await screen.findByText('files')).closest('button')!
  expect(files.textContent).toBe('filesWorkingTool server in HermesEvery Hermes agent')
  expect(files.parentElement).toBe(own.parentElement)
  const notes = screen.getByText('notes').closest('button')!
  expect(within(notes).getByText('Sign in again')).toBeDefined()
  await waitFor(() => expect(notes.querySelectorAll('.agent-glyph')).toHaveLength(1))
})

test('the add form for Hermes returns the Hermes command', async () => {
  const fetch = mount()
  const form = await hermesForm()
  fireEvent.change(within(form).getByLabelText('Name'), { target: { value: 'tickets' } })
  fireEvent.change(within(form).getByLabelText('Address or command'), {
    target: { value: 'npx -y @example/tickets --title "My tickets app"' },
  })
  fireEvent.click(within(form).getByRole('button', { name: 'Add tool server' }))
  const terminal = await screen.findByRole('group', { name: 'Run in a terminal' })
  expect(terminal.textContent).toContain('hermes mcp add tickets')
  const call = fetch.mock.calls.find(
    ([input, init]) =>
      new URL(String(input), 'http://x').pathname === '/api/settings/tool-servers' &&
      init?.method === 'POST',
  )
  expect(JSON.parse(String(call?.[1]?.body))).toEqual({
    name: 'tickets',
    command: ['npx', '-y', '@example/tickets', '--title', 'My tickets app'],
  })
  expect(screen.getByText(/Don’t paste tokens or passwords into the command/)).toBeDefined()
})

test('tool testing points to Hermes while the contract lacks its endpoint', async () => {
  mount()
  await openServer('files')
  expect(screen.queryByRole('button', { name: /test/i })).toBeNull()
  expect(screen.getByText(/testing it is done in Hermes too/)).toBeDefined()
  expect(screen.getByText(/What each tool may do is set there/)).toBeDefined()
})

test('Settings keeps the triggers and links to Connectors', async () => {
  mount(<BoldTools />)
  expect(await screen.findByRole('button', { name: 'New trigger' })).toBeDefined()
  expect(screen.getByRole('link', { name: 'Connectors' }).getAttribute('href')).toBe(
    '/b/connectors',
  )
  expect(screen.queryByRole('form', { name: 'Add a tool server' })).toBeNull()
})

test('a command with an unclosed quote is refused before it is sent', async () => {
  const fetch = mount()
  const form = await hermesForm()
  fireEvent.change(within(form).getByLabelText('Name'), { target: { value: 'tickets' } })
  fireEvent.change(within(form).getByLabelText('Address or command'), {
    target: { value: 'npx -y "unclosed' },
  })
  fireEvent.click(within(form).getByRole('button', { name: 'Add tool server' }))
  expect((await screen.findByRole('alert')).textContent).toBe('Close the quote in the command.')
  expect(
    fetch.mock.calls.some(
      ([input, init]) =>
        new URL(String(input), 'http://x').pathname === '/api/settings/tool-servers' &&
        init?.method === 'POST',
    ),
  ).toBe(false)
})

test('a tool server is removed only after the protected confirm', async () => {
  const fetch = mount()
  await openServer('notes')
  fireEvent.click(screen.getByRole('button', { name: 'Remove notes' }))
  const confirm = screen.getByRole('group', { name: 'Remove notes' })
  expect(confirm.getAttribute('data-protected')).toBe('block')
  expect(confirm.textContent).toContain(
    'Removes notes from Hermes. Agents drop it when the gateway restarts.',
  )
  expect(fetch.mock.calls.some(([, init]) => init?.method === 'DELETE')).toBe(false)
  fireEvent.click(within(confirm).getByRole('button', { name: 'Remove' }))
  await waitFor(() =>
    expect(
      fetch.mock.calls.some(
        ([input, init]) =>
          String(input).endsWith('/api/settings/tool-servers/notes') && init?.method === 'DELETE',
      ),
    ).toBe(true),
  )
  const heading = await screen.findByRole('heading', { name: 'Connectors' })
  await waitFor(() => expect(document.activeElement).toBe(heading))
})

test('Cancel puts focus back on the tool server’s Remove button', async () => {
  mount()
  await openServer('notes')
  const trigger = screen.getByRole('button', { name: 'Remove notes' })
  fireEvent.click(trigger)
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
  await waitFor(() => expect(document.activeElement).toBe(trigger))
})

test('Score’s own tool server has no Remove (2.0.4)', async () => {
  mount()
  await openServer('score')
  expect(screen.queryByRole('button', { name: /Remove/ })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: '← Connectors' }))
  await openServer('notes')
  expect(screen.getByRole('button', { name: 'Remove notes' })).toBeTruthy()
})
