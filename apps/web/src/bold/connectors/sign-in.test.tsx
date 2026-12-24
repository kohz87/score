import {
  GOOGLE_RIGHTS,
  type ConnectorSignIn,
  type GoogleRight,
  type McpServer,
} from '@score/contract'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import fc from 'fast-check'
import { useState } from 'react'
import { useLocation } from 'react-router'
import { afterEach, expect, test, vi } from 'vitest'
import { button, field, refusal, serve } from '../providers/providers-test-utils.tsx'
import { agents, disposeRoomTest, renderInRoom } from '../room/room-test-utils.tsx'
import { connectorState } from './connector-model.ts'
import { useConnectors } from './connector-queries.ts'
import { ConnectorList } from './ConnectorList.tsx'
import { ConnectorPage } from './ConnectorPage.tsx'
import { GoogleSignIn } from './GoogleSignIn.tsx'
import { endedSignIns, noReturn } from './sign-in-model.ts'
import { SignedIn } from './SignedIn.tsx'
import { SignInPanel } from './SignInPanel.tsx'

// Signing in to a connector in the browser (RT.R3-10). Every address, ID and secret is made up.

afterEach(() => {
  disposeRoomTest()
  vi.unstubAllGlobals()
})
const PASSWORD = 'made-up password'
const SECRET = 'made-up-client-secret-1'
const signIn = (over: Partial<ConnectorSignIn> = {}): ConnectorSignIn => ({
  ...{ state: 'needed', group: 'tickets', with: 'service', host: null, typesClient: false },
  ...{ clientId: null, clientKept: false, rights: [], since: null },
  ...{ elsewhere: false, wider: null, trouble: null, stillCovers: [], ...over },
})
const tickets = (over?: Partial<ConnectorSignIn>): McpServer => ({
  ...{ id: 'tickets', label: 'Tickets', url: 'https://mcp.example.com/mcp', local: false },
  ...{ auth: 'none', headerName: null, hasSecret: false, agentIds: [], tools: [] },
  ...(over && { signIn: signIn(over) }),
})
const google = (id: string, label: string, host: string, over: Partial<ConnectorSignIn> = {}) => ({
  ...{ ...tickets(), id, label, url: `https://${host}.googleapis.com/mcp/v1self` },
  signIn: signIn({ with: 'google', group: 'google:', typesClient: true, ...over }),
})
const type = (name: string | RegExp, value: string) =>
  fireEvent.change(field(name), { target: { value } })
const there = 'https://service.example.com/authorize?state=made-up'

function openPage(first: McpServer, answers: Parameters<typeof serve>[0] = {}) {
  const calls = serve({ 'GET mcp-servers': () => Response.json({ items: [first] }), ...answers })
  function Page() {
    const { data } = useConnectors()
    return data?.[0] ? <ConnectorPage server={data[0]} agents={agents} onBack={() => {}} /> : null
  }
  renderInRoom(<Page />)
  return calls
}

test('a test that finds out a sign-in is wanted offers it, and doesn’t say that the server answered', async () => {
  openPage(tickets(), {
    'POST mcp-servers/tickets/test': () => Response.json(tickets({ host: 'mcp.example.com' })),
  })
  fireEvent.click(await screen.findByRole('button', { name: 'Test' }))
  expect(await screen.findByText('It wants you to sign in.')).toBeTruthy()
  expect(screen.queryByText(/It answered/)).toBeNull()
  expect(screen.getByRole('form', { name: 'Sign in to Tickets' }).textContent).toContain(
    'mcp.example.com',
  )
  expect(button('Sign in').disabled).toBe(true)
})

test('signing in asks for the password, sends it once and leaves for the service’s page', async () => {
  const leave = vi.fn()
  let tries = 0
  const { sent } = serve({
    'POST mcp-servers/tickets/sign-in': () =>
      ++tries === 1 ? refusal('wrong_password', 403) : Response.json({ address: there }),
  })
  const one = tickets({})
  renderInRoom(<SignInPanel server={one} servers={[one]} leave={leave} />)
  type('Security password', 'another')
  fireEvent.click(button('Sign in'))
  expect(await screen.findByRole('alert')).toBeTruthy()
  expect(leave).not.toHaveBeenCalled()
  expect(field('Security password').value).toBe('')
  type('Security password', PASSWORD)
  fireEvent.click(button('Sign in'))
  await waitFor(() => expect(leave).toHaveBeenCalledWith(there))
  expect(sent.at(-1)!.body).toEqual({ password: PASSWORD, shown: { host: null, wider: null } })
  expect(document.documentElement.outerHTML).not.toContain(PASSWORD)
})

test('where the service registers nobody, a client is typed and the exact return address stands there to copy', async () => {
  const leave = vi.fn()
  const { sent } = serve({
    'POST mcp-servers/tickets/sign-in': () => Response.json({ address: there }),
  })
  const one = tickets({ typesClient: true })
  renderInRoom(<SignInPanel server={one} servers={[one]} leave={leave} />)
  expect(screen.getByText(`${window.location.origin}/b/connectors/signed-in`)).toBeTruthy()
  type('Security password', PASSWORD)
  expect(button('Sign in').disabled).toBe(true)
  type('Client ID', 'made-up-client')
  type('Client secret, if it has one', SECRET)
  fireEvent.click(button('Sign in'))
  await waitFor(() => expect(leave).toHaveBeenCalled())
  expect(sent.at(-1)!.body).toEqual({
    clientId: 'made-up-client',
    clientSecret: SECRET,
    password: PASSWORD,
    shown: { host: null, wider: null },
  })
  expect(field('Client secret, if it has one').value).toBe('')
  expect(document.documentElement.outerHTML).not.toContain(SECRET)
})

test('signed in: the page says where, and signing out needs one press', async () => {
  let now = tickets({ state: 'signed_in', host: 'service.example.com' })
  const { by } = openPage(now, {
    'GET mcp-servers': () => Response.json({ items: [now] }),
    'POST mcp-servers/tickets/sign-out': () => {
      now = tickets({ host: 'service.example.com' })
      return new Response(null, { status: 204 })
    },
  })
  expect(await screen.findByText(/at service.example.com/)).toBeTruthy()
  fireEvent.click(button('Sign out'))
  expect(await screen.findByRole('form', { name: 'Sign in to Tickets' })).toBeTruthy()
  expect(by('POST')).toHaveLength(1)
})

test('Google: the three steps, reading ticked first, one request for both, and the kept key needn’t be typed again', async () => {
  const leave = vi.fn()
  const { sent } = serve({ 'POST mcp-sign-ins/google': () => Response.json({ address: there }) })
  const mail = google('gmail', 'Gmail', 'gmailmcp')
  function Both() {
    const [servers, setServers] = useState<McpServer[]>([])
    const kept = google('gmail', 'Gmail', 'gmailmcp', { clientId: 'kept-client', clientKept: true })
    return (
      <>
        <button onClick={() => setServers([kept])}>Later</button>
        <GoogleSignIn servers={servers} leave={leave} />
      </>
    )
  }
  renderInRoom(<Both />)
  for (const [right, { label }] of Object.entries(GOOGLE_RIGHTS))
    expect(field(label).checked, label).toBe(right === 'gmail.read' || right === 'calendar.read')
  type('Security password', PASSWORD)
  expect(button('Sign in with Google').disabled).toBe(true)
  type('Client ID', 'made-up.apps.example')
  type('Client secret', SECRET)
  fireEvent.click(field(GOOGLE_RIGHTS['gmail.drafts'].label))
  fireEvent.click(button('Sign in with Google'))
  await waitFor(() => expect(leave).toHaveBeenCalledWith(there))
  expect(sent.at(-1)!.body).toEqual({
    ...{ clientId: 'made-up.apps.example', clientSecret: SECRET, password: PASSWORD },
    rights: ['gmail.read', 'calendar.read', 'gmail.drafts'],
  })
  expect(connectorState(mail)).toEqual({ text: 'Sign in', tone: 'warn' })
  type('Client ID', '')
  fireEvent.click(button('Later'))
  type('Security password', PASSWORD)
  fireEvent.click(button('Sign in with Google'))
  await waitFor(() => expect(leave).toHaveBeenCalledTimes(2))
  expect(sent.at(-1)!.body).not.toHaveProperty('clientId')
})

test('the list has Gmail and Google Calendar ready until they are added', async () => {
  const mail = google('gmail', 'Gmail', 'gmailmcp', { state: 'signed_in' })
  serve({
    'GET mcp-servers': () => Response.json({ items: [mail] }),
    'GET settings/connections': () => Response.json({ toolServers: [], messaging: [] }),
  })
  renderInRoom(
    <ConnectorList agents={agents} own={agents} onOpen={() => {}} onOpenHermes={() => {}} />,
  )
  const ready = await screen.findByRole('button', { name: /Google Calendar.*Not connected/ })
  expect(screen.queryByRole('button', { name: /Gmail.*Not connected/ })).toBeNull()
  fireEvent.click(ready)
  expect(screen.getByRole('form', { name: 'Connect Google' })).toBeTruthy()
})

test('an address nobody can come back to says what to do instead', () => {
  expect(noReturn('http://127.0.0.1:8740', 'google')).toBeNull()
  expect(noReturn('https://score.example.ts.net', 'google')).toBeNull()
  expect(noReturn('http://192.168.1.20:8740', 'service')).toContain('isn’t protected by https')
  expect(noReturn('https://192.168.1.20', 'service')).toBeNull()
  expect(noReturn('https://192.168.1.20', 'google')).toContain('address of numbers')
  expect(noReturn('https://192.168.1.20', 'google')).toContain('with the same port at both ends')
})

const Where = () => (
  <output data-testid="where">{useLocation().pathname + useLocation().search}</output>
)
const STATE = 'a'.repeat(43)
function comeBack(search: string, answer: () => Response) {
  const calls = serve({
    'POST mcp-sign-ins/finish': answer,
    'GET mcp-servers': () => Response.json({ items: [] }),
  })
  renderInRoom(
    <>
      <SignedIn />
      <Where />
    </>,
    [`/b/connectors/signed-in${search}`],
  )
  return calls
}
const where = () => screen.getByTestId('where').textContent

test('the return page takes the code out of the address, sends it once and opens the connector', async () => {
  const { by } = comeBack(
    `?code=made-up-code&state=${STATE}&iss=https%3A%2F%2Fa.example&session_state=x`,
    () => Response.json({ ids: ['tickets', 'other'] }),
  )
  await waitFor(() => expect(where()).toBe('/b/connectors?connector=tickets'))
  expect(by('POST').map(({ body }) => body)).toEqual([
    { code: 'made-up-code', state: STATE, iss: 'https://a.example' },
  ])
})

test('a return that is over, was refused or came to another browser says so, with the way on', async () => {
  const { by } = comeBack(`?error=access_denied&state=${STATE}`, () => refusal('not_paired', 401))
  expect((await screen.findByRole('alert')).textContent).toContain('isn’t paired with Score')
  expect(where()).toBe('/b/connectors/signed-in')
  expect(by('POST')).toHaveLength(1)
  expect(screen.getByRole('link', { name: 'Open Connectors' }).getAttribute('href')).toBe(
    '/b/connectors',
  )
})

test('nobody from nowhere: nothing is sent', async () => {
  const { by } = comeBack('?code=x', () => Response.json({ ids: ['tickets'] }))
  expect((await screen.findByRole('alert')).textContent).toContain('This sign-in is over')
  expect(by('POST')).toEqual([])
})

test('property: the bell has one card for each sign-in that ended, whatever shares it, the newest first', () => {
  const server = fc.record({
    state: fc.constantFrom<ConnectorSignIn['state']>('needed', 'signed_in', 'again'),
    group: fc.constantFrom('google:', 'a', 'b', 'c'),
    since: fc.constantFrom('2026-12-24T08:00:00.000Z', '2026-12-25T08:00:00.000Z'),
    rights: fc.constant<GoogleRight[]>([]),
  })
  fc.assert(
    fc.property(fc.array(fc.option(server, { nil: undefined })), (all) => {
      const servers = all.map((one, i) => ({ ...tickets(one), id: `s${i}`, label: `S${i}` }))
      const ended = endedSignIns(servers)
      const again = servers.filter((one) => one.signIn?.state === 'again')
      expect(ended.map(({ group }) => group).sort()).toEqual(
        [...new Set(again.map((one) => one.signIn!.group))].sort(),
      )
      expect(ended.flatMap(({ names }) => names).sort()).toEqual(
        again.map(({ label }) => label).sort(),
      )
      expect(ended.map(({ since }) => since)).toEqual(
        ended
          .map(({ since }) => since)
          .toSorted()
          .reverse(),
      )
    }),
  )
})
