import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { HermesCard } from './HermesCard.tsx'

afterEach(() => vi.unstubAllGlobals())

test('no number of agents is said before the team is read', () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(() => new Promise(() => {})),
  )
  const card = (loading: boolean) => (
    <QueryClientProvider client={new QueryClient()}>
      <HermesCard agents={[]} loading={loading} />
    </QueryClientProvider>
  )
  const { container, rerender } = render(card(true))
  expect(screen.getByRole('heading', { name: 'Hermes' })).toBeTruthy()
  expect(container.textContent).not.toMatch(/\d+ agents?/)
  rerender(card(false))
  expect(container.textContent).toContain('0 agents')
})
