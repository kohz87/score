import { QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, render, screen } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { afterEach, expect, test, vi } from 'vitest'
import { createQueryClient, StreamContext } from '../data/query-client.ts'
import { createStreamQueryRegistry } from '../data/resync.ts'
import { createStreamClient } from '../data/stream.ts'
import { builder, frames, markers } from './BoldScreen-helpers.tsx'
import { BoldScreenPage } from './BoldScreenPage.tsx'

const AT = '2026-10-24T09:20:00.000Z'
const sources: EventTarget[] = []
class Source extends EventTarget {
  constructor() {
    super()
    sources.push(this)
  }
  close() {}
}
const disposers: (() => void)[] = []
afterEach(() => {
  cleanup()
  disposers.splice(0).forEach((dispose) => dispose())
  vi.unstubAllGlobals()
})

/** The page of builder, whose screen is off and who works; `server` is what the server answers by then. */
function openPage() {
  const server = { asOfSeq: 1, agent: builder, sessionId: null as string | null, live: true, frames, markers, gaps: [] } // prettier-ignore
  vi.stubGlobal('fetch', (url: string) => {
    const found = /\/watch\?/.test(url) ? server : /bot-screen$/.test(url) ? { state: 'off' } : null
    return Promise.resolve(
      new Response(JSON.stringify(found ?? { error: { code: 'not_found', message: 'none' } }), {
        status: found ? 200 : 404,
      }),
    )
  })
  const queryClient = createQueryClient()
  const client = createStreamClient({ EventSourceImpl: Source })
  const queries = createStreamQueryRegistry(queryClient, client)
  disposers.push(() => {
    queries.dispose()
    client.close()
    queryClient.clear()
  })
  const router = createMemoryRouter([{ path: '/b/screens/:agentId', Component: BoldScreenPage }], {
    initialEntries: ['/b/screens/builder'],
  })
  render(
    <QueryClientProvider client={queryClient}>
      <StreamContext value={{ client, queries }}>
        <RouterProvider router={router} />
      </StreamContext>
    </QueryClientProvider>,
  )
  return server
}
const told = (seq: number, type: string, data: object) =>
  sources.at(-1)!.dispatchEvent(
    new MessageEvent(type, { data: JSON.stringify({ seq, ts: AT, type, data }), lastEventId: String(seq) }), // prettier-ignore
  )

// DT-31
test('of an agent whose screen is off the page says “Live” until its work ends, and then “Last”', async () => {
  openPage()
  expect(await screen.findByText('off', { selector: '.bold-sc-chip' })).toBeDefined()
  expect(screen.getByRole('button', { name: 'Back to live' }).textContent).toBe('● Live')
  act(() => void told(2, 'agent.updated', { ...builder, status: 'idle' }))
  expect((await screen.findByRole('button', { name: 'Back to the last step' })).textContent).toBe('● Last') // prettier-ignore
})

// DT-33
test('nor does it stay “Live” when a pause and the end of the work are heard at once, as after the way back', async () => {
  const server = openPage()
  expect((await screen.findByRole('button', { name: 'Back to live' })).textContent).toBe('● Live')
  const paused = { ...builder, status: 'paused' as const }
  Object.assign(server, { asOfSeq: 3, agent: paused, live: false })
  act(() => {
    told(2, 'agent.updated', paused)
    told(3, 'run.updated', { ...{ id: 'r9', agentId: 'builder', origin: 'score', status: 'completed' }, ...{ startedAt: AT, endedAt: AT, model: null, toolsUsed: [], tokens: null, costUsd: null, refs: [], gaps: [] } }) // prettier-ignore
  })
  expect((await screen.findByRole('button', { name: 'Back to the last step' })).textContent).toBe('● Last') // prettier-ignore
})
