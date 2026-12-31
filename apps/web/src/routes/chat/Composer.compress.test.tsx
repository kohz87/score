import { QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, expect, test, vi } from 'vitest'
import type { AgentSummary } from '@score/contract'
import { createQueryClient } from '../../data/query-client.ts'
import { Composer } from './Composer.tsx'

const codingBuilder: AgentSummary = {
  ...{ id: 'builder', name: 'Builder', role: 'Example', status: 'idle', activity: null },
  ...{ style: { color: '#6B4EFF', shape: 'circle-dot' }, model: null, served: true },
}
const queryClient = createQueryClient()
const box = () => screen.getByRole('combobox', { name: 'Message general' }) as HTMLTextAreaElement
const type = (value: string) =>
  fireEvent.change(box(), { target: { value, selectionStart: value.length } })
const fetchMock = vi.fn<typeof fetch>(async () => new Response(JSON.stringify({ items: [] })))
vi.stubGlobal('fetch', fetchMock)
const calls = (method: string) => fetchMock.mock.calls.filter(([, init]) => init?.method === method)

afterEach(() => {
  cleanup()
  queryClient.clear()
})

test('/compress for Claude Code hands the words to the meter; Codex says it can’t be asked, and doesn’t offer it', async () => {
  const seen: unknown[] = []
  const draw = (runtime: 'claude-code' | 'codex') =>
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <Composer
            roomId="general"
            roomName="general"
            agents={[{ ...codingBuilder, runtime }]}
            leadAgentId="builder"
            roomMode
            footer={({ compactSignal, compactSubject }) => {
              seen.push([compactSubject, compactSignal?.words])
              return null
            }}
          />
        </MemoryRouter>
      </QueryClientProvider>,
    )
  draw('claude-code')
  type('/comp')
  expect(
    await screen.findByRole('option', { name: /Add words for what it must keep/ }),
  ).toBeTruthy()
  type('/compress the colours we chose')
  fireEvent.keyDown(box(), { key: 'Enter' })
  await waitFor(() => expect(seen.at(-1)).toEqual(['builder', 'the colours we chose']))
  expect(box().value).toBe('')
  cleanup()
  draw('codex')
  type('/comp')
  expect(screen.queryByRole('option')).toBeNull()
  type('/compress')
  fireEvent.keyDown(box(), { key: 'Enter' })
  expect(await screen.findByText('Codex can’t be asked to compact.')).toBeTruthy()
  expect(calls('POST')).toHaveLength(0)
})
