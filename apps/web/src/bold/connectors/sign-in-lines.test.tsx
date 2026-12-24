import type { ConnectorSignIn, McpServer } from '@score/contract'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { button, field, refusal, serve } from '../providers/providers-test-utils.tsx'
import { agents, disposeRoomTest, renderInRoom } from '../room/room-test-utils.tsx'
import { connectorState } from './connector-model.ts'
import { useConnectors } from './connector-queries.ts'
import { ConnectorPage } from './ConnectorPage.tsx'
import { GoogleSignIn } from './GoogleSignIn.tsx'
import { endedSignIns } from './sign-in-model.ts'

// What the page says of a sign-in before anybody leaves, and when it doesn't work (RT.R3-10c). Everything here is made up.

afterEach(() => {
  disposeRoomTest()
  vi.unstubAllGlobals()
})
const signIn = (over: Partial<ConnectorSignIn>): ConnectorSignIn => ({
  ...{ state: 'needed', group: 'tickets', with: 'service', host: null, typesClient: false },
  ...{ clientId: null, clientKept: false, rights: [], since: null },
  ...{ elsewhere: false, wider: null, trouble: null, stillCovers: [], ...over },
})
const tickets = (over: Partial<ConnectorSignIn>): McpServer => ({
  ...{ id: 'tickets', label: 'Tickets', url: 'https://mcp.example.com/mcp', local: false },
  ...{ auth: 'none', headerName: null, hasSecret: false, agentIds: [], tools: [] },
  signIn: signIn(over),
})
const google = (id: string, label: string, over: Partial<ConnectorSignIn> = {}): McpServer => ({
  ...{ ...tickets({}), id, label, url: `https://${id}.googleapis.com/mcp/v1self` },
  signIn: signIn({ state: 'signed_in', with: 'google', group: 'google:', rights: ['gmail.read'], ...over }),
}) // prettier-ignore
function openPage(items: McpServer[], answers: Parameters<typeof serve>[0] = {}) {
  const calls = serve({ 'GET mcp-servers': () => Response.json({ items }), ...answers })
  function Page() {
    const { data } = useConnectors()
    return data?.[0] ? <ConnectorPage server={data[0]} agents={agents} onBack={() => {}} /> : null
  }
  renderInRoom(<Page />)
  return calls
}
const notes = () => screen.queryAllByRole('note').map((note) => note.textContent)
const EXPECT = 'Go on only if you expect this.'

test('another site is named with one plain line before the person goes there', async () => {
  openPage([tickets({ host: 'login.example.net', elsewhere: true })])
  const form = await screen.findByRole('form', { name: 'Sign in to Tickets' })
  expect(form.textContent).toContain('You sign in on the page of login.example.net')
  expect(form.textContent).not.toContain('on the page of mcp.example.com')
  expect(notes()).toEqual([
    `mcp.example.com asks you to sign in, and the sign-in belongs to login.example.net. ${EXPECT}`,
  ])
})

test.each([
  [{ host: 'login.example.com' }, []],
  [
    { host: 'login.example.com', wider: 'https://mcp.example.com/' },
    [`This sign-in is for all of https://mcp.example.com/, not only for this connector. ${EXPECT}`],
  ],
  [
    { host: 'login.example.net', elsewhere: true, wider: 'https://mcp.example.com/' },
    [
      `mcp.example.com asks you to sign in, and the sign-in belongs to login.example.net, and it is for all of https://mcp.example.com/. ${EXPECT}`,
    ],
  ],
])('the line for %j', async (over, lines) => {
  openPage([tickets(over)])
  await screen.findByRole('form', { name: 'Sign in to Tickets' })
  expect(notes()).toEqual(lines)
})

test('when it leads somewhere new, nobody leaves: the page reads it again, and the next press says what was read', async () => {
  const items = [tickets({ host: 'login.example.com' })]
  const { sent } = openPage(items, {
    'POST mcp-servers/tickets/sign-in': () => {
      items[0] = tickets({ host: 'login.example.net', elsewhere: true })
      return refusal('look_first', 409)
    },
  })
  await screen.findByRole('form', { name: 'Sign in to Tickets' })
  const press = () => {
    fireEvent.change(field('Security password'), { target: { value: 'made-up password' } })
    fireEvent.click(button('Sign in'))
  }
  press()
  expect(await screen.findByRole('alert')).toBeTruthy()
  await waitFor(() => expect(notes()[0]).toContain('belongs to login.example.net'))
  press()
  await waitFor(() =>
    expect(sent.at(-1)!.body).toMatchObject({ shown: { host: 'login.example.net', wider: null } }),
  )
})

test.each([
  ['client', 'refused the client ID or its secret', true],
  ['renewal', 'refused to renew', true],
  ['wider', 'more than you ticked', true],
  ['server', 'Use this client for an AI-powered agent', false],
] as const)('trouble “%s” is said, on the card too', async (trouble, words, anew) => {
  const one = google('gmailmcp', 'Gmail', { trouble })
  openPage([one])
  await screen.findByRole('region', { name: 'Sign-in' })
  expect(notes().join()).toContain(words)
  expect(connectorState(one)).toEqual({ text: 'Sign-in refused', tone: 'warn' })
  // A new sign-in is offered where it can help.
  expect(screen.queryByRole('form', { name: 'Connect Google' }) !== null).toBe(anew)
})

test('a service of its own that refused the client offers the fields again, and the bell has a card', async () => {
  const since = '2026-12-24T08:00:00.000Z'
  const one = tickets({ state: 'signed_in', typesClient: true, clientId: 'old', trouble: 'client', since }) // prettier-ignore
  openPage([one])
  expect(await screen.findByLabelText('Client ID')).toBeTruthy()
  expect(endedSignIns([one])).toEqual([{ group: 'tickets', id: 'tickets', names: ['Tickets'], since }]) // prettier-ignore
})

test('removing one of Google’s two says what the sign-in still covers, and where to end that', async () => {
  const mail = google('gmailmcp', 'Gmail')
  const days = google('calendarmcp', 'Google Calendar', { rights: ['calendar.read'] })
  openPage([days, mail])
  fireEvent.click(await screen.findByRole('button', { name: 'Remove' }))
  const said = screen.getByRole('group', { name: 'Remove Google Calendar' }).textContent
  expect(said).toContain('The sign-in stays for Gmail')
  expect(said).toContain('Sign in again with less')
})
test('that signing out ends both is said only while there are two', async () => {
  const days = google('calendarmcp', 'Google Calendar')
  openPage([google('gmailmcp', 'Gmail'), days])
  expect(await screen.findByText(/signing out ends both/)).toBeTruthy()
  disposeRoomTest()
  openPage([days])
  await screen.findByRole('region', { name: 'Sign-in' })
  expect(screen.queryByText(/signing out ends both/)).toBeNull()
})
test('the last of them says that the sign-in goes too', async () => {
  openPage([google('gmailmcp', 'Gmail')])
  fireEvent.click(await screen.findByRole('button', { name: 'Remove' }))
  expect(screen.getByRole('group', { name: 'Remove Gmail' }).textContent).toContain('its sign-in')
})
test('the page of the one that stays offers a sign-in with less', async () => {
  openPage([google('gmailmcp', 'Gmail', { stillCovers: ['calendar.read'] })])
  fireEvent.click(await screen.findByRole('button', { name: 'Sign in again with less' }))
  expect(notes().join()).toContain('still covers more than your connectors use: read events')
  expect(field('Read mail').checked).toBe(true)
  expect(field('Read events and free times').checked).toBe(false)
})

test('Google’s steps: the policy to agree to, seven days, who sends no mail and whose memory it is', () => {
  renderInRoom(<GoogleSignIn servers={[]} />)
  const { textContent } = screen.getByRole('form', { name: 'Connect Google' })
  expect(textContent).toContain('User Data Policy')
  expect(textContent).toContain('a new sign-in every seven days')
  expect(textContent).toContain('Score lets no agent send mail.')
  expect(textContent).toContain('Score’s own agents save nothing to their memory')
  expect(textContent).not.toContain('No agent can send')
})
