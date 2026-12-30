import type { AgentDetail, AgentProfile, SandboxStatus, ScreensStatus } from '@score/contract'
import { useQuery } from '@tanstack/react-query'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { button, refusal, serve } from '../providers/providers-test-utils.tsx'
import { agents, disposeRoomTest, renderInRoom } from '../room/room-test-utils.tsx'
import { ComputerScreens } from '../shared-browser/ComputerScreens.tsx'
import { profileQuery } from './profile-queries.ts'
import { ScreenSwitch } from './ScreenSwitch.tsx'

// "Screen and browser" on an agent's page, and what Settings › Computer says of the screens (RT.R6-9).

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
const sandbox = (desk: SandboxStatus['desk']): SandboxStatus => ({
  docker: { ready: true, reason: null },
  local: { ready: true, reason: null, note: null },
  desk,
})
function open(
  profile: Partial<AgentProfile> = {},
  answers: Parameters<typeof serve>[0] = {},
  desk: SandboxStatus['desk'] = { ready: true, reason: null },
) {
  let now = { ...start, ...profile }
  const server = serve({
    'GET agents/builder/profile': () => Response.json(now),
    'GET settings/sandbox': () => Response.json(sandbox(desk)),
    'PATCH agents/builder/profile': (body) => {
      now = { ...now, ...(body as Partial<AgentProfile>) }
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
const box = () => screen.findByRole<HTMLInputElement>('switch', { name: 'Screen and browser' })

test('off at first; on is one press and no password, and then its screen can be opened', async () => {
  const { by } = open()
  expect((await box()).checked).toBe(false)
  expect(screen.getByText(/It works in a browser of its own, without your files/)).toBeDefined()
  expect(screen.queryByRole('link')).toBeNull()
  fireEvent.click(await box())
  const link = await screen.findByRole('link', { name: 'Open builder’s screen' })
  expect(link.getAttribute('href')).toBe('/b/screen/builder')
  expect((await box()).checked).toBe(true)
  expect(by('PATCH').map(({ body }) => body)).toEqual([{ screen: true }])
})

test('turning it off says what ends and waits for a yes', async () => {
  const { by } = open({ screen: true })
  fireEvent.click(await box())
  const asks = screen.getByRole('group', { name: 'Turn off builder’s screen' })
  expect(asks.textContent).toMatch(/goes off now, also in the middle of a job/)
  expect(asks.textContent).toMatch(/signed in to stays until you remove builder/)
  expect(document.activeElement).toBe(button('Keep it on'))
  fireEvent.click(button('Keep it on'))
  expect(screen.queryByRole('group')).toBeNull()
  expect((await box()).checked).toBe(true)
  expect(by('PATCH')).toEqual([])
  fireEvent.click(await box())
  fireEvent.click(button('Turn off'))
  await waitFor(async () => expect((await box()).checked).toBe(false))
  expect(by('PATCH').map(({ body }) => body)).toEqual([{ screen: false }])
  expect(screen.queryByRole('group')).toBeNull()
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
