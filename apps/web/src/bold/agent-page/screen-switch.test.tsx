import type { AgentDetail, AgentProfile, SandboxStatus, ScreensStatus } from '@score/contract'
import { useQuery } from '@tanstack/react-query'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { button, refusal, serve } from '../providers/providers-test-utils.tsx'
import { agents, disposeRoomTest, renderInRoom } from '../room/room-test-utils.tsx'
import { ComputerScreens } from '../shared-browser/ComputerScreens.tsx'
import { profileQuery } from './profile-queries.ts'
import { ScreenSwitch } from './ScreenSwitch.tsx'

// "Screen" on a Score agent's page: a browser, a Linux desktop or none (decision 263), and what Settings › Computer says of the screens (RT.R6-9).

afterEach(() => {
  disposeRoomTest()
  vi.unstubAllGlobals()
})
const start: AgentProfile = {
  ...{ id: 'builder', name: 'builder', role: '', effort: null, fallbacks: [] },
  persona: { text: '', revision: 0 },
  instructions: { text: '', revision: 0 },
  model: { providerId: 'demo', model: 'small' },
  ...{ sandbox: 'docker', network: false, workspace: null, screen: false, desktop: false },
  webSearch: true,
}
const agent = { ...agents[1]!, engine: 'score' } as AgentDetail
const sandbox = (
  desk: SandboxStatus['desk'],
  desktop: SandboxStatus['desktop'],
): SandboxStatus => ({
  docker: { ready: true, reason: null },
  local: { ready: true, reason: null, note: null },
  ...{ desk, desktop },
})
function open(
  profile: Partial<AgentProfile> = {},
  answers: Parameters<typeof serve>[0] = {},
  desk: SandboxStatus['desk'] = { ready: true, reason: null },
  desktop: SandboxStatus['desktop'] = { ready: true, reason: null },
) {
  let now = { ...start, ...profile }
  const server = serve({
    'GET agents/builder/profile': () => Response.json(now),
    'GET settings/sandbox': () => Response.json(sandbox(desk, desktop)),
    'PATCH agents/builder/profile': (body) => {
      // As the server: one turned on turns the other off.
      const patch = body as Partial<AgentProfile>
      now = {
        ...now,
        ...(patch.desktop ? { screen: false } : patch.screen ? { desktop: false } : {}),
        ...patch,
      }
      return Response.json(now)
    },
    ...answers,
  })
  function Page() {
    const { data } = useQuery(profileQuery('builder'))
    return data ? <ScreenSwitch agent={agent} profile={data} /> : null
  }
  renderInRoom(<Page />)
  return server
}
const box = (name: 'Browser' | 'Desktop' = 'Browser') =>
  screen.findByRole<HTMLInputElement>('switch', { name })
/** Its place is kept while there is nothing to open, so that no line below moves. */
const isOffered = () =>
  !screen.getByRole('link', { name: 'Open builder’s screen' }).hasAttribute('data-off')

test('off at first; on is one press and no password, and then its screen can be opened', async () => {
  const { by } = open()
  expect((await box()).checked).toBe(false)
  expect(screen.getByText(/It works there without your files and sign-ins/)).toBeDefined()
  expect(screen.getByText(/One of the two at a time/)).toBeDefined()
  expect(isOffered()).toBe(false)
  fireEvent.click(await box())
  await waitFor(() => expect(isOffered()).toBe(true))
  const link = screen.getByRole('link', { name: 'Open builder’s screen' })
  expect(link.getAttribute('href')).toBe('/b/screen/builder')
  expect((await box()).checked).toBe(true)
  expect(by('PATCH').map(({ body }) => body)).toEqual([{ screen: true }])
})

test('turning it off says what ends and waits for a yes', async () => {
  const { by } = open({ screen: true })
  fireEvent.click(await box())
  const asks = screen.getByRole('dialog', { name: 'Turn off builder’s browser?' })
  expect(asks.textContent).toMatch(/goes off now, also in the middle of a job/)
  expect(asks.textContent).toMatch(/signed in to stays until you remove builder/)
  fireEvent.click(button('Keep it on'))
  expect(screen.queryByRole('dialog')).toBeNull()
  expect((await box()).checked).toBe(true)
  expect(by('PATCH')).toEqual([])
  fireEvent.click(await box())
  fireEvent.click(button('Turn off'))
  await waitFor(async () => expect((await box()).checked).toBe(false))
  expect(by('PATCH').map(({ body }) => body)).toEqual([{ screen: false }])
  expect(screen.queryByRole('dialog')).toBeNull()
})

test('only one is on: the other one takes its place after a yes, and nothing moves on the page', async () => {
  const { by } = open({ screen: true })
  const lines = () => document.querySelector('.bold-cs')!.querySelectorAll('p, label, a').length
  await box()
  const before = lines()
  fireEvent.click(await box('Desktop'))
  const asks = screen.getByRole('dialog', { name: 'Give builder a desktop instead?' })
  expect(asks.textContent).toMatch(/Only one can be on\. The browser goes off now/)
  fireEvent.click(button('Keep the browser'))
  expect(by('PATCH')).toEqual([])
  fireEvent.click(await box('Desktop'))
  fireEvent.click(button('Use the desktop'))
  await waitFor(async () => expect((await box('Desktop')).checked).toBe(true))
  expect((await box()).checked).toBe(false)
  expect(by('PATCH').map(({ body }) => body)).toEqual([{ desktop: true }])
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  expect(lines()).toBe(before)
})

const driver = {
  ...{ state: 'not_set_up', reason: null, got: 0, bytes: 5, version: '1', source: '' },
  licences: [],
}
test.each([
  ['not set up', driver, 'Not set up yet.'],
  ['another reason', { ...driver, state: 'ready' }, 'xfwm4 is missing.'],
  ['nobody can say more', null, 'xfwm4 is missing.'],
])(
  'a desktop that can’t start here says why and can’t be turned on: %s',
  async (_name, answer, words) => {
    const answers: Parameters<typeof serve>[0] = answer
      ? { 'GET settings/linux-desktop/driver': () => Response.json(answer) }
      : {}
    open({}, answers, { ready: true, reason: null }, { ready: false, reason: 'xfwm4 is missing.' })
    expect(await screen.findByText(words)).toBeDefined()
    expect((await box('Desktop')).disabled).toBe(true)
    expect((await box()).disabled).toBe(false)
  },
)

test('one that is on can still be turned off when it can’t start any more', async () => {
  open({ desktop: true }, {}, undefined, { ready: false, reason: 'xfwm4 is missing.' })
  expect(await screen.findByText('xfwm4 is missing.')).toBeDefined()
  expect((await box('Desktop')).disabled).toBe(false)
  fireEvent.click(await box('Desktop'))
  fireEvent.click(button('Turn off'))
  await waitFor(async () => expect((await box('Desktop')).disabled).toBe(true))
})

test('a refusal is said and the switch stays; a computer that isn’t ready says why and where', async () => {
  open(
    {},
    { 'PATCH agents/builder/profile': () => refusal('internal', 500) },
    { ready: false, reason: 'Docker isn’t running.' },
  )
  expect(await screen.findByText(/This computer isn’t ready for it\. Docker isn’t running\./)).toBeDefined() // prettier-ignore
  expect(screen.getByRole('link', { name: 'Open Settings › Computer' }).getAttribute('href')).toBe(
    '/b/settings/computer',
  )
  fireEvent.click(await box())
  expect((await screen.findByRole('alert')).textContent).not.toBe('')
  expect((await box()).checked).toBe(false)
})

const reached: ScreensStatus = {
  ...{ on: 1, max: 3 },
  reached: [
    {
      ...{ agentId: 'builder', name: 'builder' },
      hosts: Array.from({ length: 8 }, (_, index) => ({
        ...{ host: `site-${index}.example`, times: index + 1 },
        lastAt: '2026-12-24T09:08:00.000Z',
      })),
    },
    {
      ...{ agentId: null, name: 'Shared browser' },
      hosts: [{ host: 'bank.example', times: 2, lastAt: '2026-12-24T09:08:00.000Z' }],
    },
  ],
}
test('Settings says whether screens are ready, how many are on, and which sites they reached', async () => {
  serve({ 'GET settings/screens': () => Response.json(reached) })
  renderInRoom(<ComputerScreens desk={{ ready: true, reason: null }} />)
  expect(await screen.findByText('1 of at most 3 on now.')).toBeDefined()
  expect(screen.getByText('Ready')).toBeDefined()
  const list = screen.getByRole('list', { name: 'Sites builder reached' })
  expect(within(list).getAllByRole('listitem')).toHaveLength(6)
  fireEvent.click(button('Show all 8'))
  expect(within(list).getAllByRole('listitem')).toHaveLength(8)
  // Names of sites, and nothing to open.
  expect(within(list).queryByRole('link')).toBeNull()
  expect(screen.getByRole('list', { name: 'Sites Shared browser reached' }).textContent).toContain(
    'bank.example 2×',
  )
})

test.each([
  ['nothing yet', () => Response.json({ on: 0, max: 3, reached: [] }), /Nothing since Score started/], // prettier-ignore
  ['no such page', () => refusal('not_found', 404), /This Score has no screens/],
  ['an error', () => refusal('internal', 500), /what the screens reached/],
])('Settings › Screens: %s', async (_name, answer, words) => {
  serve({ 'GET settings/screens': answer })
  renderInRoom(<ComputerScreens desk={{ ready: false, reason: 'Docker isn’t running.' }} />)
  expect((await screen.findAllByText(words)).length).toBeGreaterThan(0)
  expect(screen.getByText(/Docker isn’t running\. Until then, no screen turns on/)).toBeDefined()
  expect(screen.getByText('Can’t turn on')).toBeDefined()
})
