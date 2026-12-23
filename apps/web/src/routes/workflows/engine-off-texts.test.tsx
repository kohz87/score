import type { WorkflowRunDetail } from '@score/contract'
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { dispositionText } from '../orchestrations/step-card.tsx'
import { CodingHeldBackCard } from './WorkflowCodingCards.tsx'
import { waitingLabel, waitingText } from './workflow-run-model.ts'

// RT.E1: what a refused coding step says names its own engine, and offers nothing that would only be refused.

afterEach(cleanup)

const SENTENCE = 'Claude Code is turned off. You can turn it on in Settings › Connections.'

test('a step refused for good reads as the server’s sentence', () => {
  expect(dispositionText(`engine_off: ${SENTENCE}`)).toBe(SENTENCE)
  expect(dispositionText('engine_refused: Codex refused this step 20 times')).toBe(
    'Codex refused this step 20 times',
  )
})

test('a coding step’s waiting line never names Hermes', () => {
  for (const waiting of ['hermes_unavailable', 'refusal_limit'] as const) {
    expect(waitingLabel(waiting, 'Codex')).toContain('Codex')
    expect(waitingLabel(waiting, 'Codex')).not.toContain('Hermes')
    expect(waitingLabel(waiting, null)).toBe(waitingText[waiting])
  }
})

test('a held step of a turned-off engine says so and offers only Stop', () => {
  const run = {
    revision: 1,
    definition: { nodes: [{ id: 'draft', kind: 'agent', label: 'Draft', agentId: 'old' }] },
    nodeStates: [
      {
        nodeId: 'draft',
        revision: 1,
        renewals: 0,
        waitingFor: 'agent_unavailable',
        reason: SENTENCE,
      },
    ],
  } as unknown as WorkflowRunDetail
  const idle = { isPending: false, error: null, mutate: vi.fn() }
  render(
    <CodingHeldBackCard
      run={run}
      nodeId="draft"
      actions={{ tryAgain: idle, stop: idle } as never}
    />,
  )
  const card = screen.getByRole('region', { name: 'Draft can’t start' })
  expect(card.textContent).toContain(SENTENCE)
  expect(card.textContent).not.toContain('20 times')
  expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull()
  expect(screen.getByRole('button', { name: 'Stop the run' })).toBeDefined()
})
