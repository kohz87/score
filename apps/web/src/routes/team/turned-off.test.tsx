import { CodingAgentSchema, type CodingAgent } from '@score/contract'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, expect, test } from 'vitest'
import { CodingAlerts } from './CodingAlerts.tsx'
import { CodingFacts } from './CodingFacts.tsx'
import { turnedOffReason } from './turned-off.ts'

afterEach(cleanup)

const SENTENCE = 'Claude Code is turned off. You can turn it on in Settings › Connections.'
const agent = (cli: Partial<CodingAgent['cli']>): CodingAgent =>
  CodingAgentSchema.parse({
    id: 'old',
    name: 'Old',
    role: '',
    instructions: '',
    instructionsEtag: 'e',
    runtime: 'claude-code',
    workspace: '/w',
    permission: 'workspace-write',
    model: null,
    style: { color: '#19C39A', shape: 'hexagon' },
    quota: 'Uses your Claude plan quota.',
    quotaFloorPercent: 10,
    cli: { state: 'ready', version: null, testedVersions: [], problem: null, ...cli },
    heldGroups: [],
    createdAt: '2026-10-09T00:00:00.000Z',
  })
const show = (coding: CodingAgent) =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <CodingFacts coding={coding} />
        <CodingAlerts coding={coding} />
      </MemoryRouter>
    </QueryClientProvider>,
  )

test('only the server’s state turns an agent off, and its sentence is the reason', () => {
  expect(turnedOffReason(undefined)).toBeNull()
  expect(turnedOffReason(agent({}))).toBeNull()
  expect(turnedOffReason(agent({ state: 'not_installed' }))).toBeNull()
  expect(turnedOffReason(agent({ state: 'not_supported', problem: SENTENCE }))).toBe(SENTENCE)
})

test('a turned-off agent says so with the server’s sentence, not as a failed version', () => {
  show(agent({ state: 'not_supported', problem: SENTENCE }))
  const alerts = screen.getByRole('region', { name: 'Needs attention' })
  expect(alerts.textContent).toContain(SENTENCE)
  expect(alerts.textContent).toContain('You can remove the agent.')
  expect(alerts.textContent).not.toContain('can’t run')
  expect(screen.queryByText('Quota source')).toBeNull()
})
