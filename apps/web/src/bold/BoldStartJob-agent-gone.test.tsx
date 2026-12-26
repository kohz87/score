import type { AgentSummary } from '@score/contract'
import { act, fireEvent, waitFor, within } from '@testing-library/react'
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

beforeEach(beginStartJobTest)
afterEach(() => {
  endStartJobTest()
  vi.restoreAllMocks()
})

test('an agent that leaves the team while the dialog is open is no longer asked about or sent, though it was ticked', async () => {
  const listening = vi.spyOn(EventTarget.prototype, 'addEventListener')
  open('/b?start=job')
  const at = listening.mock.calls.findIndex(([type]) => type === 'agent.updated')
  const stream = listening.mock.contexts[at] as EventTarget
  /** Tells the open page that an agent changed. */
  const tellAgent = (data: AgentSummary, seq = 2) => {
    const event = { seq, ts: '2026-12-27T09:00:00.000Z', type: 'agent.updated', data }
    const frame = { data: JSON.stringify(event), lastEventId: String(seq) }
    stream.dispatchEvent(new MessageEvent(event.type, frame))
  }
  const dialog = await startDialog()
  const picker = await within(dialog).findByRole('group', { name: 'Agents allowed' })
  const box = (name: string) => within(picker).getByRole('checkbox', { name })
  // From here on the choice is the person's own list, not "everyone".
  fireEvent.click(await within(picker).findByRole('checkbox', { name: 'reviewer' }))
  const designer = agents.find((agent) => agent.id === 'designer')!
  const incarnationId = '6f1c2a34-5b6d-4e7f-8a9b-0c1d2e3f4a5b'
  const lifecycle = { state: 'removed' as const, incarnationId, operationId: null }
  act(() => tellAgent({ ...designer, lifecycle }))
  await waitFor(() => expect(within(picker).queryByText('designer')).toBeNull())
  await waitFor(() => expect(startJobState.preflightUrls.at(-1)).toBe('builder'))
  fireEvent.click(await fillLeadJob(dialog))
  await waitFor(() => expect(startJobState.orchestrationBodies).toHaveLength(1))
  expect(startJobState.orchestrationBodies[0]).toMatchObject({ allowedAgents: ['builder'] })
  // Back on the team, it is ticked as the person left it.
  act(() => tellAgent(designer, 3))
  await waitFor(() => expect((box('designer') as HTMLInputElement).checked).toBe(true))
})
