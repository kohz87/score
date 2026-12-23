import type { AgentDetail } from '@score/contract'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { expect, test } from 'vitest'
import { AssignedTile } from '../agent-page/AssignedTile.tsx'
import { job, mount, repeating as state, sent } from './repeating-helpers.tsx'

// The agent page's Assigned links do what they say (decision 183): the filter set, or the new-job panel open with
// the agent chosen.
const tile = [
  {
    path: '/b/agents/builder',
    element: <AssignedTile agent={{ id: 'builder' } as AgentDetail} />,
  },
]

function seed() {
  state.jobs = [job('b1', 'builder', { title: 'Morning summary' }), job('l1', 'lead')]
}

test('Open schedules lands on the list with that agent chosen', async () => {
  seed()
  mount('/b/agents/builder', tile)
  fireEvent.click(await screen.findByRole('link', { name: 'Open schedules' }))
  const filter = (await screen.findByRole('combobox', { name: 'Assigned to' })) as HTMLSelectElement
  await waitFor(() => expect(filter.selectedOptions[0]?.textContent).toBe('builder · 1'))
  expect(screen.getByText('Morning summary')).toBeTruthy()
  expect(screen.queryByText('Job l1')).toBeNull()
})

test('New schedule lands on the new-job panel with that agent assigned', async () => {
  seed()
  mount('/b/agents/builder', tile)
  fireEvent.click(await screen.findByRole('link', { name: 'New schedule' }))
  const panel = await screen.findByRole('complementary', { name: 'New schedule' })
  const who = within(panel).getByRole('radiogroup', { name: 'Assigned to' })
  expect(within(who).getByRole('radio', { name: 'builder' }).getAttribute('aria-checked')).toBe(
    'true',
  )
})

test('?new=1&agent= opens the panel for an agent with no jobs, on an empty list', async () => {
  mount('/b/workflows/scheduled?new=1&agent=reviewer')
  const panel = await screen.findByRole('complementary', { name: 'New schedule' })
  expect(
    within(within(panel).getByRole('radiogroup', { name: 'Assigned to' }))
      .getByRole('radio', { name: 'reviewer' })
      .getAttribute('aria-checked'),
  ).toBe('true')
  expect(sent('POST')).toHaveLength(0)
})
