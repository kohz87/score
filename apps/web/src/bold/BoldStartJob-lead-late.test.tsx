import { fireEvent, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import {
  agents,
  beginStartJobTest,
  endStartJobTest,
  fillLeadJob,
  open,
  startDialog,
  startJobState,
} from './BoldStartJob-helpers.tsx'

// NEW LW-s-23: who leads the chat is read a moment after the team. The dialog guessed the first agent meanwhile.

beforeEach(beginStartJobTest)
afterEach(endStartJobTest)

/** The team is there, with an agent before the lead; the chat's own read waits until it is let go. */
function lateRoom() {
  const first = { ...agents[1]!, id: 'aide', name: 'aide' }
  const answer = globalThis.fetch
  let letGo = () => {}
  const held = new Promise<void>((resolve) => (letGo = resolve))
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const { pathname } = new URL(String(input), 'http://x')
    if (pathname === '/api/team-room') await held
    if (pathname === '/api/agents') return Response.json({ asOfSeq: 1, items: [first, ...agents] })
    return answer(input, init)
  })
  return letGo
}

test('no agent can be ticked before it is known who leads, and none is left out afterwards', async () => {
  const letGo = lateRoom()
  open('/b?start=job')
  const dialog = await startDialog()
  await within(dialog).findByText('Reading who leads this chat…')
  // The team itself is there: the advisor's list already names it.
  await within(dialog).findAllByText('aide')
  expect(within(dialog).queryByRole('group', { name: 'Agents allowed' })).toBeNull()
  expect(startJobState.preflightUrls).toEqual([])

  letGo()
  const picker = await within(dialog).findByRole('group', { name: 'Agents allowed' })
  const boxes = within(picker).getAllByRole<HTMLInputElement>('checkbox')
  expect(boxes.map((box) => box.closest('label')?.textContent)).toEqual([
    'aide',
    'builder',
    'reviewer',
    'designer',
  ])
  expect(boxes.every((box) => box.checked)).toBe(true)
  fireEvent.click(within(picker).getByRole('checkbox', { name: 'builder' }))
  fireEvent.click(await fillLeadJob(dialog))
  await waitFor(() => expect(startJobState.orchestrationBodies).toHaveLength(1))
  expect(startJobState.orchestrationBodies[0]).toMatchObject({
    leadAgentId: 'lead',
    allowedAgents: ['aide', 'reviewer', 'designer'],
  })
})
