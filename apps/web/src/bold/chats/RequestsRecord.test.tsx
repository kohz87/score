import type { Approval } from '@score/contract'
import { QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { createQueryClient, StreamContext } from '../../data/query-client.ts'
import { createStreamQueryRegistry } from '../../data/resync.ts'
import { createStreamClient } from '../../data/stream.ts'
import { approval } from '../room/needs-inline-helpers.tsx'
import { agents } from '../room/room-test-utils.tsx'
import { RunRequests } from './RequestsRecord.tsx'

class Source extends EventTarget {
  close() {}
}

const disposers: (() => void)[] = []
afterEach(() => {
  cleanup()
  disposers.splice(0).forEach((dispose) => dispose())
  vi.unstubAllGlobals()
})

const at = (minute: number) => new Date(Date.UTC(2026, 9, 24, 9, minute)).toISOString()
const of = (n: number, runId: string, over: Partial<Approval> = {}): Approval => ({
  ...approval,
  id: `a${n}`,
  command: `make step-${n}`,
  createdAt: at(n),
  refs: [{ kind: 'run', runId }],
  ...over,
})
const over = (choice: 'once' | 'deny', n: number): Partial<Approval> => ({
  phase: 'decided',
  status: choice === 'deny' ? 'denied' : 'approved',
  actionable: false,
  decision: { choice, by: 'you', at: at(n) },
  delivery: 'applied',
})

function mount(pages: Approval[][], since: string) {
  const reads = vi.fn((input: RequestInfo | URL) => {
    const page = Number(new URL(String(input), 'http://score.test').searchParams.get('cursor') ?? 0)
    const nextCursor = page + 1 < pages.length ? String(page + 1) : null
    return Promise.resolve(
      new Response(JSON.stringify({ asOfSeq: 1, items: pages[page], nextCursor })),
    )
  })
  vi.stubGlobal('fetch', reads)
  const queryClient = createQueryClient()
  const client = createStreamClient({ EventSourceImpl: Source })
  const queries = createStreamQueryRegistry(queryClient, client)
  disposers.push(() => {
    queries.dispose()
    client.close()
    queryClient.clear()
  })
  render(
    <QueryClientProvider client={queryClient}>
      <StreamContext value={{ client, queries }}>
        <RunRequests id="run" since={since} runIds={['r1', 'r2']} agents={agents} />
      </StreamContext>
    </QueryClientProvider>,
  )
  return reads
}

test('a run lists each of its requests with the answer, oldest first, and no other run’s', async () => {
  const reads = mount(
    [
      [of(9, 'r2'), of(8, 'other')],
      [of(7, 'r1', over('deny', 10)), of(6, 'r1', over('once', 7))],
      [of(1, 'other')],
      [of(0, 'other')],
    ],
    at(5),
  )
  await waitFor(() => expect(screen.getAllByRole('listitem')).toHaveLength(3))
  const rows = screen.getAllByRole('listitem').map((row) => row.textContent)
  expect(rows[0]).toContain('make step-6You allowed it')
  expect(rows[1]).toContain('make step-7You didn’t allow it')
  expect(rows[2]).toContain('make step-9Waiting for you')
  // Read back to when the run began, and no further.
  expect(reads).toHaveBeenCalledTimes(3)
})

test('a run without requests draws nothing', async () => {
  const reads = mount([[of(1, 'other')]], at(5))
  await waitFor(() => expect(reads).toHaveBeenCalled())
  expect(screen.queryByText('Requests for your permission')).toBeNull()
})
