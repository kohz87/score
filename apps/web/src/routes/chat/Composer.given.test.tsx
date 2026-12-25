import type { AgentSummary } from '@score/contract'
import { QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, expect, test, vi } from 'vitest'
import { createQueryClient } from '../../data/query-client.ts'
import { Composer } from './Composer.tsx'
import { loadDraft, loadGiven, saveDraft, saveGivenDraft } from './composer-model.ts'
import { messagesQuery } from './queries.ts'

// Words the page puts in the box aren't the person's: the server is told which they were (decision 231).

const agent: AgentSummary = {
  ...{ id: 'lead', name: 'Lead', role: 'Example', status: 'idle', activity: null, model: null },
  ...{ style: { color: '#6B4EFF', shape: 'circle-dot' }, served: true },
}
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  localStorage.clear()
})

/** Sends what stands in the box, with `typed` after it, and answers with what went out. */
async function sent(typed: string) {
  const bodies: { text: string; given?: string }[] = []
  vi.stubGlobal('fetch', async (_input: string, init: RequestInit = {}) => {
    if (init.method !== 'POST') return Response.json({ items: [] })
    bodies.push(JSON.parse(init.body as string) as (typeof bodies)[number])
    const { text } = bodies[0]!
    return Response.json({
      ...{ routedTo: ['lead'], command: null },
      message: {
        ...{ id: 'm1', roomId: 'general', author: { kind: 'you' }, to: [], streaming: false },
        ...{ parts: [{ kind: 'text', text }], refs: [], createdAt: '2026-12-25T08:00:00.000Z' },
      },
    })
  })
  const client = createQueryClient()
  const data = { items: [], nextCursor: null, typing: {} }
  client.setQueryData(messagesQuery('general').key, { asOfSeq: 1, data })
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <Composer roomId="general" roomName="general" agents={[agent]} leadAgentId="lead" />
      </MemoryRouter>
    </QueryClientProvider>,
  )
  const box = screen.getByRole<HTMLTextAreaElement>('combobox', { name: /^Message/ })
  fireEvent.change(box, { target: { value: `${box.value}${typed}` } })
  fireEvent.keyDown(box, { key: 'Enter' })
  await waitFor(() => expect(bodies).toHaveLength(1))
  await waitFor(() => expect(loadDraft('general')).toBe(''))
  return bodies[0]!
}

test('what the page put in the box goes along as given, and is forgotten once it was sent', async () => {
  saveGivenDraft('general', 'Change the app “Telegram digest”: ')
  expect(await sent('make it blue')).toMatchObject({
    text: 'Change the app “Telegram digest”: make it blue',
    given: 'Change the app “Telegram digest”: ',
  })
  expect(loadGiven('general')).toBe('')
})

test('what the person typed alone has nothing given', async () => {
  expect(await sent('Tell me on Telegram')).not.toHaveProperty('given')
})

test('words the page adds to a draft leave the person’s own words theirs; an emptied box forgets both', () => {
  saveDraft('general', 'My own words')
  saveGivenDraft('general', 'My own words\nPlease read a.md. ', 'Please read a.md.')
  expect(loadGiven('general')).toBe('Please read a.md.')
  saveGivenDraft(
    'general',
    'My own words\nPlease read a.md. Please read b.md. ',
    'Please read b.md.',
  )
  expect(loadGiven('general')).toBe('Please read a.md.\n\nPlease read b.md.')
  saveDraft('general', '')
  expect(loadGiven('general')).toBe('')
})
