import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import { disposers, open, teamState } from './bold-team-helpers.tsx'

test('Team cards show state, engine, model and what it does; the name opens the agent, Message its chat', async () => {
  open('/b/agents')
  expect(await screen.findByRole('heading', { name: 'Agents' })).toBeDefined()

  const card = (await screen.findByRole('link', { name: 'builder' })).closest('article')!
  expect(within(card).getByText('Working')).toBeDefined()
  expect(within(card).getByText('Adding feed pagination')).toBeDefined()
  expect(within(card).getByText('Next model')).toBeDefined()
  expect(within(card).getByRole('link', { name: 'builder' }).getAttribute('href')).toBe(
    '/b/agents/builder',
  )
  expect(within(card).getByRole('link', { name: 'Message' }).getAttribute('href')).toBe(
    '/b?with=builder',
  )
  const coderCard = screen.getByRole('link', { name: 'coder' }).closest('article')!
  expect(within(coderCard).getByText('Codex')).toBeDefined()
  // Neither the tasks nor the week's report could be read: no figure, never a 0.
  expect(document.querySelector('.bold-agentcard-figures')).toBeNull()
})

test('Pause everyone is in the ⋯ menu; while it holds, a line says so with Resume everyone', async () => {
  const base = vi.mocked(fetch).getMockImplementation()!
  let paused = false
  const sent: string[] = []
  vi.mocked(fetch).mockImplementation(async (input, init) => {
    const { pathname } = new URL(String(input), 'http://x')
    if (init?.method === 'POST' && /^\/api\/team\/(pause|resume)$/.test(pathname)) {
      sent.push(pathname)
      paused = pathname.endsWith('pause')
    }
    const response = await base(input, init)
    return pathname === '/api/now'
      ? Response.json({ ...((await response.json()) as object), paused })
      : response
  })
  open('/b/agents')
  fireEvent.click(await screen.findByRole('button', { name: 'More actions' }))
  fireEvent.click(screen.getByRole('menuitem', { name: /^Pause everyone/ }))
  await waitFor(() => expect(sent).toEqual(['/api/team/pause']))
  expect(await screen.findByText(/^Everyone is paused/)).toBeDefined()
  expect(screen.queryByRole('button', { name: 'More actions' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Resume everyone' }))
  await waitFor(() => expect(sent).toEqual(['/api/team/pause', '/api/team/resume']))
})

test('Team says so when there are no agents and when the list cannot load', async () => {
  teamState.agentsReply = () => Response.json({ asOfSeq: 1, items: [] })
  teamState.watchReply = () => Response.json({ items: [] })
  open('/b/agents')
  expect(await screen.findByText('No agents yet')).toBeDefined()
  // NEW U1-31c: one button, in the middle of the page; none beside the title.
  const add = screen.getByRole('link', { name: 'Add your first agent' })
  expect(add.closest('.page-empty')).not.toBeNull()
  expect(screen.queryByRole('button', { name: /Add an agent/ })).toBeNull()
  fireEvent.click(add)
  const dialog = await screen.findByRole('dialog', { name: 'Add an agent' })
  fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }))
  await waitFor(() => expect(document.activeElement).toBe(add))
  cleanup()
  disposers.splice(0).forEach((dispose) => dispose())

  teamState.agentsReply = () =>
    Response.json({ error: { code: 'unavailable', message: 'no' } }, { status: 500 })
  open('/b/agents')
  const alert = await screen.findByRole('alert')
  expect(within(alert).getByText('Couldn’t load the team')).toBeDefined()
  expect(within(alert).getByRole('button', { name: 'Try again' })).toBeDefined()
})
