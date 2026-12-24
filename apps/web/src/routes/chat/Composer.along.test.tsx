import type { AgentSummary, CodeAboutPart } from '@score/contract'
import { QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, expect, test, vi } from 'vitest'
import { createQueryClient } from '../../data/query-client.ts'
import { Composer } from './Composer.tsx'
import type { GoesAlong } from './composer-types.ts'
import { messagesQuery } from './queries.ts'

// What goes along with a message from the page around the box (RT.U4-13).

const agent: AgentSummary = {
  ...{ id: 'lead', name: 'Lead', role: 'Example', status: 'idle', activity: null, model: null },
  ...{ style: { color: '#6B4EFF', shape: 'circle-dot' }, served: true },
}
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})
const about = (path: string): GoesAlong => {
  const part: CodeAboutPart = {
    ...{ kind: 'code', folder: 'project:p1', name: 'p1', worksIn: 'project:p1', path, lines: null },
  }
  return { part, request: { folder: 'project:p1', root: '/work/p1', path, lines: null } }
}

test('a message that is sent once more, after its chat was opened again, takes along what it took the first time', async () => {
  const bodies: { text: string; code?: { path: string } }[] = []
  const answers = [
    Response.json({ error: { code: 'conflict', message: 'This job is closed.' } }, { status: 409 }),
    Response.json({
      ...{ routedTo: ['lead'], command: null },
      message: {
        ...{ id: 'm1', roomId: 'general', author: { kind: 'you' }, to: [], streaming: false },
        ...{ parts: [{ kind: 'text', text: 'Why?' }], refs: [] },
        createdAt: '2026-12-24T08:00:00.000Z',
      },
    }),
  ]
  vi.stubGlobal('fetch', async (_input: string, init: RequestInit = {}) => {
    if (init.method !== 'POST') return Response.json({ items: [] })
    bodies.push(JSON.parse(init.body as string) as (typeof bodies)[number])
    return answers.shift()!
  })
  const client = createQueryClient()
  const data = { items: [], nextCursor: null, typing: {} }
  client.setQueryData(messagesQuery('general').key, { asOfSeq: 1, data })
  let path = 'a.ts'
  let open = () => {}
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <Composer
          roomId="general"
          roomName="general"
          agents={[agent]}
          leadAgentId="lead"
          jobId="job-1"
          goesAlong={() => about(path)}
          onClosedJob={() => new Promise((resolve) => (open = resolve))}
        />
      </MemoryRouter>
    </QueryClientProvider>,
  )
  const box = screen.getByRole('combobox', { name: /^Message/ })
  fireEvent.change(box, { target: { value: 'Why?' } })
  fireEvent.keyDown(box, { key: 'Enter' })
  const again = await screen.findByRole('button', { name: 'Reopen' })
  // The person has gone on to another file.
  path = 'b.ts'
  fireEvent.click(again)
  await act(async () => open())
  await waitFor(() => expect(bodies).toHaveLength(2))
  expect(bodies.map(({ code }) => code!.path)).toEqual(['a.ts', 'a.ts'])
})
