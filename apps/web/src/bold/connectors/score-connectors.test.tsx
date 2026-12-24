import type { AgentDetail, McpServer, McpTool } from '@score/contract'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import fc from 'fast-check'
import { afterEach, expect, test, vi } from 'vitest'
import { AgentConnectorsSection } from '../agent-page/AgentConnectorsSection.tsx'
import { coderDetail } from '../bold-team-fixtures.ts'
import { button, field, refusal, serve } from '../providers/providers-test-utils.tsx'
import { agents, disposeRoomTest, renderInRoom } from '../room/room-test-utils.tsx'
import {
  changeRequest,
  connectorChange,
  createRequest,
  draftOf,
  LEVELS,
  losesToken,
  toolNote,
} from './connector-model.ts'
import { useConnectors } from './connector-queries.ts'
import { ConnectorList } from './ConnectorList.tsx'
import { ConnectorPage } from './ConnectorPage.tsx'

// Score's own connectors (RT.R3-16): adding one, its agents, and what each of its tools may do.

afterEach(() => {
  disposeRoomTest()
  vi.unstubAllGlobals()
})
const digest = (letter: string) => letter.repeat(64)
const tool = (over: Partial<McpTool> = {}): McpTool => ({
  name: 'search',
  description: 'Finds tickets',
  digest: digest('a'),
  level: 'ask',
  changed: false,
  gone: false,
  saysReadOnly: true,
  ...over,
})
const tickets = (over: Partial<McpServer> = {}): McpServer => ({
  id: 'tickets',
  label: 'Tickets',
  url: 'https://mcp.example.com/mcp',
  local: false,
  auth: 'none',
  headerName: null,
  hasSecret: false,
  agentIds: [],
  tools: [tool()],
  ...over,
})
function openPage(server: McpServer, answers: Parameters<typeof serve>[0] = {}) {
  const calls = serve({ 'GET mcp-servers': () => Response.json({ items: [server] }), ...answers })
  function Page() {
    const { data } = useConnectors()
    return data?.[0] ? (
      <ConnectorPage server={data[0]} agents={[agents[0]!]} onBack={() => {}} />
    ) : null
  }
  renderInRoom(<Page />)
  return calls
}
const level = (name = 'search') => field(`What ${name} may do`)
const TOKEN = 'made-up-token-1'

test('one with a token asks for the password, and neither stays anywhere after the answer', async () => {
  let tries = 0
  const opened = vi.fn()
  const { by } = serve({
    'GET mcp-servers': () => Response.json({ items: [] }),
    'GET settings/connections': () => Response.json({ toolServers: [], messaging: [] }),
    'POST mcp-servers': () =>
      ++tries === 1
        ? refusal('wrong_password', 403)
        : Response.json(tickets({ auth: 'bearer', hasSecret: true }), { status: 201 }),
  })
  renderInRoom(
    <ConnectorList agents={agents} own={agents} onOpen={opened} onOpenHermes={() => {}} />,
  )
  // With nothing connected the page shows what can be: no empty page of its own.
  await screen.findByText('Gmail')
  expect(screen.getByText('Google Calendar')).toBeDefined()
  expect(document.querySelector('.page-empty')).toBeNull()
  expect(screen.getAllByRole('button', { name: /Add your own/ })).toHaveLength(1)
  fireEvent.click(button('Add your own'))
  const set = (name: string, value: string) => fireEvent.change(field(name), { target: { value } })
  set('Name', 'Tickets')
  set('Address', 'https://mcp.example.com/mcp')
  expect(button('Add connector').disabled).toBe(false)
  for (const password of ['wrong-secret', 'right-secret']) {
    set('Token, if it needs one', TOKEN)
    expect(button('Add connector').disabled).toBe(true)
    set('Security password', password)
    fireEvent.click(button('Add connector'))
    await waitFor(() => expect(by('POST')).toHaveLength(password === 'wrong-secret' ? 1 : 2))
    if (password === 'wrong-secret') {
      await screen.findByRole('alert')
      expect(field('Token, if it needs one').value).toBe('')
      // Nothing is stored without the token the person gave, unless they say so.
      expect(button('Add connector').disabled).toBe(true)
      expect(screen.getByText(/Enter the token again/)).toBeDefined()
    }
    for (const secret of [TOKEN, password]) expect(document.body.innerHTML).not.toContain(secret)
  }
  await waitFor(() => expect(opened).toHaveBeenCalledWith('tickets'))
  expect(by('POST')[1]!.body).toEqual({
    ...{ id: 'tickets', label: 'Tickets', url: 'https://mcp.example.com/mcp', local: false },
    ...{ auth: 'bearer', secret: TOKEN, password: 'right-secret' },
  })
})

test('a password is forgotten with its field; another address says what it ends', async () => {
  openPage(tickets({ auth: 'bearer', hasSecret: true }))
  await screen.findByText('Finds tickets')
  fireEvent.click(document.getElementById('connector-change')!)
  const set = (name: string, value: string) => fireEvent.change(field(name), { target: { value } })
  const token = () => screen.getAllByLabelText<HTMLInputElement>(/token/i)[0]!
  fireEvent.change(token(), { target: { value: TOKEN } })
  set('Security password', 'secret')
  expect(button('Save').disabled).toBe(false)
  fireEvent.change(token(), { target: { value: '' } })
  expect(screen.queryByLabelText('Security password')).toBeNull()
  fireEvent.change(token(), { target: { value: TOKEN } })
  expect(field('Security password').value).toBe('')
  expect(button('Save').disabled).toBe(true)

  set('Address', 'https://mcp.example.com/other')
  expect(screen.getByText(/every tool asks first again, and what you allowed/)).toBeDefined()
  set('Address', 'https://other.example.com/mcp')
  expect(screen.getByText(/the stored token is deleted/)).toBeDefined()
  set('Address', 'https://mcp.example.com/mcp')
  expect(screen.queryByText(/asks first again/)).toBeNull()
})

test('"Runs without asking" takes the password for the tool as it is shown; "Off" doesn’t', async () => {
  const { by } = openPage(tickets(), {
    'PUT mcp-servers/tickets/tools/search': (body) =>
      Response.json(tool({ level: (body as { level: McpTool['level'] }).level })),
  })
  await screen.findByText('Finds tickets')
  fireEvent.change(level(), { target: { value: 'run' } })
  expect(by('PUT')).toEqual([])
  expect(button('Let it run').disabled).toBe(true)
  fireEvent.change(field('Security password'), { target: { value: 'secret' } })
  fireEvent.click(button('Let it run'))
  await waitFor(() => expect(screen.queryByLabelText('Security password')).toBeNull())
  expect(level().value).toBe('run')
  fireEvent.change(level(), { target: { value: 'off' } })
  await waitFor(() => expect(level().value).toBe('off'))
  expect(by('PUT').map(({ body }) => body)).toEqual([
    { level: 'run', digest: digest('a'), password: 'secret' },
    { level: 'off', digest: digest('a') },
  ])
})

test('a tool that changed says it asks again; a level meant for the older one isn’t kept', async () => {
  const newer = tool({ digest: digest('b'), description: 'Finds and deletes', changed: true })
  openPage(tickets({ tools: [tool({ level: 'run' })] }), {
    'PUT mcp-servers/tickets/tools/search': () => refusal('conflict', 409, newer),
  })
  await screen.findByText('Finds tickets')
  fireEvent.change(level(), { target: { value: 'off' } })
  expect((await screen.findByRole('alert')).textContent).toMatch(/changed since you looked/)
  expect(screen.getByText('Finds and deletes')).toBeDefined()
  expect(screen.getByText('Changed since you allowed it: asks again')).toBeDefined()
  expect(level().value).toBe('ask')
})

test('agents are ticked on its page and on the agent’s, as one whole list', async () => {
  const answer = (body: unknown) =>
    Response.json(tickets({ agentIds: (body as { agentIds: string[] }).agentIds }))
  const page = openPage(tickets(), { 'PUT mcp-servers/tickets/agents': answer })
  const box = await screen.findByRole<HTMLInputElement>('checkbox')
  fireEvent.click(box)
  await waitFor(() => expect(box.checked).toBe(true))
  expect(page.by('PUT')[0]!.body).toEqual({ agentIds: [agents[0]!.id] })
  disposeRoomTest()

  const own = serve({
    'GET mcp-servers': () => Response.json({ items: [tickets({ agentIds: ['other'] })] }),
    'PUT mcp-servers/tickets/agents': answer,
  })
  renderInRoom(<AgentConnectorsSection agent={coderDetail as AgentDetail} />)
  const ticks = await screen.findByRole('group', { name: 'Connectors it may use' })
  fireEvent.click(within(ticks).getByRole('checkbox'))
  await waitFor(() => expect(own.by('PUT')[0]?.body).toEqual({ agentIds: ['other', 'coder'] }))
})

test('no text calls a tool safe, not even one that says it only reads', () => {
  const notes = [true, false, null].flatMap((saysReadOnly) =>
    [true, false].flatMap((changed) =>
      [true, false].map((gone) => toolNote(tool({ saysReadOnly, changed, gone }))),
    ),
  )
  for (const text of [...Object.values(LEVELS), ...notes])
    expect(text ?? '').not.toMatch(/\bsafe|trusted|harmless/i)
  expect(toolNote(tool())).toMatch(/can’t check/)
})

const url = fc.constantFrom(
  ...['https://mcp.example.com/mcp', 'https://mcp.example.com/other', 'http://10.0.0.2/mcp', 'no'],
)
const draft = fc.record({
  name: fc.constantFrom('Tickets', 'Ünï', '', ' Desk 2 '),
  url,
  local: fc.boolean(),
  token: fc.constantFrom('', 'short', TOKEN),
})
test('a request holds a password exactly when the contract asks for one, and a token only when typed', () => {
  fc.assert(
    fc.property(draft, fc.boolean(), (typed, hasSecret) => {
      const made = createRequest(typed, 'secret')
      if (made) {
        expect(made.password !== undefined).toBe(typed.local || typed.token !== '')
        expect(made.secret).toBe(typed.token || undefined)
      }
      const server = tickets({ hasSecret, auth: hasSecret ? 'bearer' : 'none' })
      const change = connectorChange(server, typed)
      const sent = changeRequest(change, 'secret')
      if (sent) {
        expect(sent.password !== undefined).toBe(
          typed.url !== server.url || typed.token !== '' || typed.local,
        )
        expect(sent.secret).toBe(typed.token || undefined)
      }
      expect(losesToken(server, typed)).toBe(!typed.url.startsWith('https://mcp.example.com/'))
    }),
    { numRuns: 150 },
  )
  expect(connectorChange(tickets(), draftOf(tickets()))).toEqual({})
})
