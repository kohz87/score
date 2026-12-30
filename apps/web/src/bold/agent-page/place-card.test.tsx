import type { AgentProfile, SandboxStatus } from '@score/contract'
import { useQuery } from '@tanstack/react-query'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import fc from 'fast-check'
import { afterEach, expect, test, vi } from 'vitest'
import { BoldComputer } from '../BoldComputer.tsx'
import { button, field, refusal, serve } from '../providers/providers-test-utils.tsx'
import { disposeRoomTest, renderInRoom } from '../room/room-test-utils.tsx'
import { needsPassword, placeChange, RESETS, type Place } from './place-model.ts'
import { PlaceCard } from './PlaceCard.tsx'
import { profileQuery } from './profile-queries.ts'

// Where a Score agent's commands run (RT.R3-16), on its page and in Settings.

afterEach(() => {
  disposeRoomTest()
  vi.unstubAllGlobals()
})
const profile: AgentProfile = {
  id: 'helper',
  name: 'helper',
  role: '',
  persona: { text: '', revision: 0 },
  instructions: { text: '', revision: 0 },
  model: { providerId: 'demo', model: 'small' },
  effort: null,
  fallbacks: [],
  sandbox: 'docker',
  network: false,
  workspace: null,
  screen: false,
  desktop: false,
  webSearch: true,
}
const ready: SandboxStatus = {
  docker: { ready: true, reason: null },
  local: { ready: true, reason: null, note: 'This kernel can’t limit memory here.' },
  desk: { ready: false, reason: 'Not yet.' },
}
function open(answers: Parameters<typeof serve>[0] = {}, start = profile, status = ready) {
  let now = start
  const server = serve({
    'GET agents/helper/profile': () => Response.json(now),
    'GET settings/sandbox': () => Response.json(status),
    'GET workspaces': () => Response.json({ workspaces: [] }),
    'PATCH agents/helper/profile': (body) => {
      now = { ...now, ...(body as Partial<Place>) }
      return Response.json(now)
    },
    ...answers,
  })
  function Page() {
    const { data } = useQuery(profileQuery('helper'))
    return data ? <PlaceCard profile={data} /> : null
  }
  renderInRoom(<Page />)
  return server
}
const network = () => screen.findByLabelText<HTMLInputElement>('Commands may use the network')

test('network on needs the password; a wrong one keeps the change and leaves no trace of itself', async () => {
  let tries = 0
  const { by } = open({
    'PATCH agents/helper/profile': () =>
      ++tries === 1 ? refusal('wrong_password', 403) : Response.json({ ...profile, network: true }),
  })
  fireEvent.click(await network())
  // What the change resets is said before it is saved.
  expect(screen.getByText(RESETS)).toBeDefined()
  expect(button('Save').disabled).toBe(true)
  fireEvent.change(field('Security password'), { target: { value: 'not-this-one' } })
  fireEvent.click(button('Save'))
  await screen.findByRole('alert')
  expect((await network()).checked).toBe(true)
  expect(field('Security password').value).toBe('')
  expect(document.body.innerHTML).not.toContain('not-this-one')
  fireEvent.change(field('Security password'), { target: { value: 'the-right-one' } })
  fireEvent.click(button('Save'))
  expect(await screen.findByText(/It counts from the next command/)).toBeDefined()
  expect(by('PATCH').map(({ body }) => body)).toEqual([
    { network: true, password: 'not-this-one' },
    { network: true, password: 'the-right-one' },
  ])
  expect(screen.queryByLabelText('Security password')).toBeNull()
})

test('what isn’t ready can’t be chosen and says why; the note of a weaker sandbox shows', async () => {
  open({}, profile, {
    docker: { ready: true, reason: null },
    local: { ready: false, reason: 'Bubblewrap is missing.', note: null },
    desk: { ready: false, reason: 'Not yet.' },
  })
  expect(await screen.findByText('Not ready: Bubblewrap is missing.')).toBeDefined()
  expect(field(/^This computer/).disabled).toBe(true)
  expect(field(/^Docker/).disabled).toBe(false)
})

test('This computer shows what is weaker and asks for the password; Cancel takes it back', async () => {
  const { by } = open()
  expect(await screen.findByText('This kernel can’t limit memory here.')).toBeDefined()
  fireEvent.click(field(/^This computer/))
  expect(field('Security password')).toBeDefined()
  fireEvent.click(button('Cancel'))
  expect(field(/^Docker/).checked).toBe(true)
  expect(by('PATCH')).toEqual([])
})

test('NEW U1-23c: a folder made by Score, or a path; the warning stands there only with a folder', async () => {
  const { by } = open({
    'POST agents/helper/profile/workspace': () =>
      Response.json({ ...profile, workspace: '/data/helper' }),
  })
  await network()
  expect(screen.queryByRole('note')).toBeNull()
  fireEvent.click(button('Make a folder'))
  expect(await screen.findByText('Made a folder for it.')).toBeDefined()
  expect(screen.getByRole('note').textContent).toMatch(/Git settings and scripts/)
  fireEvent.change(field('Folder'), { target: { value: 'other' } })
  // Nothing typed yet: Save must not take the folder away.
  expect(button('Save').disabled).toBe(true)
  fireEvent.change(field('Path of the folder'), { target: { value: ' /home/you/site ' } })
  fireEvent.click(button('Save'))
  await waitFor(() =>
    expect(by('PATCH').map(({ body }) => body)).toEqual([{ workspace: '/home/you/site' }]),
  )
})

test('on this computer another folder needs the password, one made by Score too', async () => {
  const start: AgentProfile = { ...profile, sandbox: 'local' }
  const { by } = open(
    {
      'POST agents/helper/profile/workspace': () =>
        Response.json({ ...start, workspace: '/data/helper' }),
    },
    start,
  )
  await network()
  expect(button('Make a folder').disabled).toBe(true)
  fireEvent.change(field('Security password'), { target: { value: 'the-right-one' } })
  fireEvent.click(button('Make a folder'))
  expect(await screen.findByText('Made a folder for it.')).toBeDefined()
  expect(by('POST').map(({ body }) => body)).toEqual([{ password: 'the-right-one' }])
  expect(screen.queryByLabelText('Security password')).toBeNull()
  fireEvent.change(field('Folder'), { target: { value: 'other' } })
  fireEvent.change(field('Path of the folder'), { target: { value: '/home/you/site' } })
  expect(button('Save').disabled).toBe(true)
  fireEvent.change(field('Security password'), { target: { value: 'the-right-one' } })
  fireEvent.click(button('Save'))
  await waitFor(() =>
    expect(by('PATCH').map(({ body }) => body)).toEqual([
      { workspace: '/home/you/site', password: 'the-right-one' },
    ]),
  )
})

const place = fc.record<Place>({
  sandbox: fc.constantFrom('docker', 'local'),
  network: fc.boolean(),
  workspace: fc.option(fc.constantFrom('/a', '/b')),
})
test('a change holds exactly what differs, and asks for the password only when it opens more', () => {
  fc.assert(
    fc.property(place, place, (from, to) => {
      const change = placeChange(from, to)
      expect({ ...from, ...change }).toEqual(to)
      for (const [key, value] of Object.entries(change ?? {}))
        expect(from[key as keyof Place]).not.toBe(value)
      const otherFolder = to.workspace !== null && to.workspace !== from.workspace
      expect(needsPassword(from, change)).toBe(
        (to.sandbox === 'local' && (from.sandbox !== 'local' || otherFolder)) ||
          (to.network && !from.network),
      )
    }),
    { numRuns: 100 },
  )
})

test('Settings says what is ready, what is missing and what to do, and checks again', async () => {
  const { by } = serve({
    'GET settings/sandbox': () =>
      Response.json({ ...ready, docker: { ready: false, reason: 'Docker doesn’t answer.' } }),
  })
  renderInRoom(<BoldComputer />)
  expect((await screen.findByText(/Docker doesn’t answer\./)).textContent).toMatch(/start Docker/)
  expect(screen.getByText('Not ready')).toBeDefined()
  expect(screen.getByText('Ready')).toBeDefined()
  const checks = () => by('GET').filter(({ path }) => path === 'settings/sandbox')
  expect(checks()).toHaveLength(1)
  fireEvent.click(button('Check again'))
  await waitFor(() => expect(checks()).toHaveLength(2))
})
