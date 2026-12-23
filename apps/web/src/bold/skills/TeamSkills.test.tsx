import { QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { createQueryClient, StreamContext } from '../../data/query-client.ts'
import { createStreamQueryRegistry } from '../../data/resync.ts'
import { createStreamClient } from '../../data/stream.ts'
import { TeamSkills } from './TeamSkills.tsx'

class Source extends EventTarget {
  close() {}
}
const digest = 'a'.repeat(64)
const SKILL = '---\nname: notes\ndescription: Use it for release notes.\n---\n'
const stored = {
  name: 'notes',
  description: 'Use it for release notes.',
  digest,
  files: [{ path: 'SKILL.md', bytes: 80 }],
  agents: ['tester'],
  updatedAt: '2026-12-22T10:00:00.000Z',
}
let items: (typeof stored)[] = []
let refuse: { status: number; message: string } | null = null
let requests: { method: string; url: string; body: unknown; key: string | null }[] = []
const writes = () => requests.filter(({ method }) => method !== 'GET')

let dispose = () => {}
function mount(there: (typeof stored)[] = []) {
  items = there
  const queryClient = createQueryClient()
  const client = createStreamClient({ EventSourceImpl: Source })
  const queries = createStreamQueryRegistry(queryClient, client)
  render(
    <QueryClientProvider client={queryClient}>
      <StreamContext value={{ client, queries }}>
        <TeamSkills />
      </StreamContext>
    </QueryClientProvider>,
  )
  dispose = () => {
    queries.dispose()
    client.close()
    queryClient.clear()
  }
}

beforeEach(() => {
  items = []
  refuse = null
  requests = []
  vi.stubGlobal(
    'fetch',
    vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      const method = init?.method ?? 'GET'
      const body: unknown = init?.body ? JSON.parse(String(init.body)) : null
      const key = new Headers(init?.headers).get('Idempotency-Key')
      requests.push({ method, url, body, key })
      const json = (data: unknown, status = 200) => Promise.resolve(Response.json(data, { status }))
      if (method !== 'GET' && refuse)
        return json({ error: { code: 'conflict', message: refuse.message } }, refuse.status)
      if (method === 'PUT') {
        items = [stored]
        return json(stored)
      }
      if (method === 'DELETE') {
        items = []
        return json({ name: 'notes' })
      }
      if (url === '/api/skills') return json({ items })
      if (url.startsWith('/api/skills/notes/files'))
        return json({ path: 'SKILL.md', text: `${SKILL}<img src=x> [a](https://example.com)` })
      return json({ asOfSeq: 1, items: [] })
    }),
  )
})
afterEach(() => {
  cleanup()
  dispose()
  vi.unstubAllGlobals()
})

async function choose(text = SKILL) {
  await waitFor(() =>
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Add a folder' }).disabled).toBe(
      false,
    ),
  )
  const file = new File([text], 'SKILL.md')
  Object.defineProperty(file, 'webkitRelativePath', { value: 'notes/SKILL.md' })
  fireEvent.change(screen.getByLabelText('Folder of a skill'), { target: { files: [file] } })
  return within(await screen.findByRole('group', { name: 'Add the skill notes' }))
}

test('a folder is shown first and sent once when it is accepted', async () => {
  mount()
  const preview = await choose()
  expect(preview.getByText('Add “notes”?').parentElement!.getAttribute('data-protected')).toBe(
    'flex',
  )
  expect(preview.getByText(/^SKILL\.md · /)).toBeTruthy()
  expect(writes()).toHaveLength(0)
  const add = preview.getByRole('button', { name: 'Add it' })
  fireEvent.click(add)
  await waitFor(() => expect(screen.queryByRole('group', { name: /^Add the skill/ })).toBeNull())
  expect(writes()).toEqual([
    {
      method: 'PUT',
      url: '/api/skills/notes',
      body: { files: [{ path: 'SKILL.md', text: SKILL }] },
      key: expect.any(String) as string,
    },
  ])
  expect(await screen.findByRole('article', { name: 'notes' })).toBeTruthy()
})

test('one that is there already is replaced by name of what was seen, and a refusal is read out', async () => {
  mount([stored])
  await screen.findByRole('article', { name: 'notes' })
  const preview = await choose()
  expect(preview.getByText('Replace “notes”?')).toBeTruthy()
  expect(preview.getByText(/tester will load the new text/)).toBeTruthy()
  refuse = { status: 409, message: 'This skill was changed meanwhile.' }
  fireEvent.click(preview.getByRole('button', { name: 'Replace it' }))
  expect((await preview.findByRole('alert')).textContent).toBe('This skill was changed meanwhile.')
  expect(writes()[0]!.body).toMatchObject({ baseDigest: digest })
})

test('a folder that can’t be one has no button to add it', async () => {
  mount()
  const preview = await choose('---\nname: notes\n---\n'.replace('notes', 'My Notes')).catch(() =>
    within(screen.getByRole('group', { name: 'Add the skill My Notes' })),
  )
  expect(preview.getByRole('alert').textContent).toMatch(/can’t be the name of a skill/)
  expect(preview.queryByRole('button', { name: 'Add it' })).toBeNull()
  fireEvent.click(preview.getByRole('button', { name: 'Cancel' }))
  expect(writes()).toHaveLength(0)
})

test('the text is shown as it is written: no link and no picture comes out of it', async () => {
  mount([stored])
  fireEvent.click(await screen.findByRole('button', { name: 'Look into notes' }))
  const text = await screen.findByLabelText('SKILL.md')
  expect(text.tagName).toBe('PRE')
  expect(text.textContent).toContain('<img src=x> [a](https://example.com)')
  expect(text.childElementCount).toBe(0)
})

test('Remove names the agents that load it, and asks first', async () => {
  mount([stored])
  fireEvent.click(await screen.findByRole('button', { name: 'Remove notes' }))
  const ask = within(screen.getByRole('group', { name: 'Remove skill' }))
  expect(ask.getByText(/tester can no longer load it/)).toBeTruthy()
  expect(writes()).toHaveLength(0)
  fireEvent.click(ask.getByRole('button', { name: 'Remove' }))
  await waitFor(() => expect(writes()).toHaveLength(1))
  expect(writes()[0]).toMatchObject({ method: 'DELETE', url: '/api/skills/notes' })
  expect(await screen.findByText(/^No skills yet\./)).toBeTruthy()
})
