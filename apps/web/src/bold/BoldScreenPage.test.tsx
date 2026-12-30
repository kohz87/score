import { QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, render, screen } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { afterEach, expect, test, vi } from 'vitest'
import { createQueryClient, StreamContext } from '../data/query-client.ts'
import { createStreamQueryRegistry } from '../data/resync.ts'
import { createStreamClient } from '../data/stream.ts'
import { builder, frames, markers } from './BoldScreen-helpers.tsx'
import { BoldScreenPage } from './BoldScreenPage.tsx'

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

// DT-31
test('of an agent whose screen is off the page says “Live” until its work ends, and then “Last”', async () => {
  const watch = { asOfSeq: 1, agent: builder, sessionId: null, live: true, frames, markers, gaps: [] } // prettier-ignore
  vi.stubGlobal('fetch', (url: string) => {
    const found = /\/watch\?/.test(url) ? watch : /bot-screen$/.test(url) ? { state: 'off' } : null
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
  expect(await screen.findByText('off', { selector: '.bold-sc-chip' })).toBeDefined()
  expect(screen.getByRole('button', { name: 'Back to live' }).textContent).toBe('● Live')
  const data = { seq: 2, ts: '2026-10-24T09:20:00.000Z', type: 'agent.updated', data: { ...builder, status: 'idle' } } // prettier-ignore
  const event = new MessageEvent(data.type, { data: JSON.stringify(data), lastEventId: '2' })
  act(() => void sources.at(-1)!.dispatchEvent(event))
  expect((await screen.findByRole('button', { name: 'Back to the last step' })).textContent).toBe('● Last') // prettier-ignore
})
