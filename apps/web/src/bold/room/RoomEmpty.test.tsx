import type { AgentSummary } from '@score/contract'
import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, expect, test } from 'vitest'
import { RoomEmpty } from './RoomEmpty.tsx'

afterEach(cleanup)

test('a command’s note shows in an empty room too, with its action (Undo)', () => {
  let undone = false
  render(
    <MemoryRouter>
      <RoomEmpty
        agents={[]}
        lead={undefined}
        onStart={() => {}}
        notes={[
          {
            id: 'n1',
            at: '2026-11-10T00:00:00.000Z',
            text: 'You set builder’s model to deep (example-large) for this chat',
            action: { label: 'Undo', run: () => (undone = true) },
          },
        ]}
      />
    </MemoryRouter>,
  )
  expect(screen.getByText('Your team is ready. What first?')).toBeDefined()
  expect(screen.getByText(/You set builder’s model to deep/)).toBeDefined()
  screen.getByRole('button', { name: 'Undo' }).click()
  expect(undone).toBe(true)
})

test('an empty room names who leads it (LW-t-11)', () => {
  const lead = { id: 'atlas', name: 'Atlas' } as AgentSummary
  const room = (who: AgentSummary | undefined) => (
    <MemoryRouter>
      <RoomEmpty agents={[]} lead={who} onStart={() => {}} />
    </MemoryRouter>
  )
  const { rerender } = render(room(lead))
  expect(screen.getByText(/Atlas splits it up and brings in/)).toBeDefined()
  rerender(room(undefined))
  expect(screen.getByText(/The lead splits it up/)).toBeDefined()
})
