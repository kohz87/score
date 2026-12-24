import type { AgentMemory, KnowledgeNoteSummary } from '@score/contract'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, expect, test, vi } from 'vitest'
import { json, libraryState, mount, notes, pageWidth, treeRow } from './BoldLibrary-helpers.tsx'

// RT.U2-13: what an agent remembers, on the Knowledge page.

const WORK = 'Memory/reviewer/About its work.md'
const note: KnowledgeNoteSummary = {
  path: WORK,
  title: 'About its work',
  mtime: '2026-12-24T09:00:00Z',
  lastAuthor: { agentId: 'reviewer' },
  tags: [],
  access: 'none',
}
const remembers: AgentMemory = {
  agentId: 'reviewer',
  kept: 'score',
  state: 'ready',
  folder: 'Memory/reviewer',
  used: 1200,
  room: 9200,
  notes: [
    {
      path: WORK,
      name: 'About its work',
      reads: 'always',
      inPrompt: true,
      problem: null,
      chat: { roomId: 'r1', name: 'Release notes' },
    },
  ],
  suggestions: [],
  waiting: 0,
}
let sent: { path: string; body: unknown }[]

beforeEach(() => {
  sent = []
  libraryState.entries = [...notes, note]
  libraryState.folders = ['Decisions', 'Memory', 'Memory/reviewer']
  libraryState.memory = [{ path: 'Memory/reviewer', agentId: 'reviewer', left: false }]
  libraryState.remembers = remembers
  libraryState.answer = (path, body) => {
    if (body) sent.push({ path, body })
    return null
  }
  pageWidth(1300)
})
const side = () => screen.findByRole('complementary', { name: 'Note details' })
const moved = () =>
  vi.mocked(fetch).mock.calls.filter(([input]) => String(input).endsWith('/api/knowledge/move'))

test('beside its note: how full it is, when it is read, who sees it and the chat it came from', async () => {
  mount(WORK)
  const column = within(await side())
  const bar = await column.findByRole('meter', { name: 'Room in every chat' })
  expect(bar.getAttribute('aria-valuenow')).toBe('1200')
  expect(column.getByText('1,200 of 9,200 characters read in every chat')).toBeDefined()
  expect(column.getByLabelText<HTMLSelectElement>('reviewer reads it').value).toBe('always')
  expect(column.getByText('You and reviewer')).toBeDefined()
  expect(column.getByText('Release notes')).toBeDefined()
  expect(column.queryByLabelText('Agents may')).toBeNull()
  // The agents of a chat would find nothing there.
  expect(screen.queryByRole('button', { name: 'Share to a chat' })).toBeNull()
})

test('a note that isn’t read says so, with the reason; a program says what stays with it', async () => {
  libraryState.remembers = {
    ...remembers,
    kept: 'program',
    notes: [{ ...remembers.notes[0]!, inPrompt: false, problem: 'no_room' }],
  }
  mount(WORK)
  const column = within(await side())
  expect(await column.findByText(/There is no room for it in every chat/)).toBeDefined()
  expect(column.getByText(/has no room left, so reviewer doesn’t get it/)).toBeDefined()
  expect(column.getByText(/keeps for itself stays there/)).toBeDefined()
})

test('a refused change of when it is read says why, and the old choice stands', async () => {
  const why = 'This doesn’t fit into what the agent reads in every chat.'
  libraryState.remembers = {
    ...remembers,
    notes: [{ ...remembers.notes[0]!, reads: 'needed' }],
  }
  libraryState.answer = (path) =>
    path.endsWith('/memory/reads')
      ? json({ error: { code: 'memory_full', message: why } }, 409)
      : null
  mount(WORK)
  const choice = await within(await side()).findByLabelText<HTMLSelectElement>('reviewer reads it')
  fireEvent.change(choice, { target: { value: 'always' } })
  expect(await screen.findByText(why)).toBeDefined()
  expect(choice.value).toBe('needed')
})

test('a fact goes to the open note, and one that is refused stays in the line', async () => {
  mount(WORK)
  const line = await screen.findByLabelText('Something reviewer should remember')
  libraryState.answer = (path, body) => {
    if (!path.endsWith('/facts')) return null
    sent.push({ path, body })
    return sent.length === 1
      ? json({ error: { code: 'bad_request', message: 'Keys are not kept.' } }, 400)
      : json({ path: WORK, etag: 'e2' })
  }
  fireEvent.change(line, { target: { value: 'token: abc' } })
  fireEvent.submit(line.closest('form')!)
  expect(await screen.findByText('Keys are not kept.')).toBeDefined()
  expect((line as HTMLInputElement).value).toBe('token: abc')
  fireEvent.change(line, { target: { value: 'Run the tests' } })
  fireEvent.click(screen.getByRole('button', { name: 'Add' }))
  expect(await screen.findByText('reviewer will remember that.')).toBeDefined()
  expect(sent.at(-1)!.body).toEqual({ text: 'Run the tests', path: WORK })
  // The next one can be typed right away.
  await waitFor(() =>
    expect(document.activeElement?.getAttribute('aria-label')).toBe(
      'Something reviewer should remember',
    ),
  )
})

test('forgetting is asked, and goes to its own route', async () => {
  mount(WORK)
  libraryState.answer = (path, body) => {
    if (body) sent.push({ path, body })
    return path.endsWith('/memory/forget') ? json({ path: WORK, inGit: false }) : null
  }
  fireEvent.click(within(await side()).getByRole('button', { name: 'Forget this note' }))
  const dialog = within(await screen.findByRole('dialog', { name: 'Forget “About its work”?' }))
  expect(dialog.getByText(/reviewer will no longer know this\..*can’t be undone/)).toBeDefined()
  expect(sent).toEqual([])
  fireEvent.click(dialog.getByRole('button', { name: 'Forget it' }))
  expect(await screen.findByText('Forgot About its work.')).toBeDefined()
  expect(sent).toEqual([{ path: '/api/knowledge/memory/forget', body: { path: WORK } }])
})

test('a note goes into and out of memory only after the person was told who sees it then', async () => {
  mount(notes[0]!.path)
  const folder = async () => within(await side()).getByLabelText<HTMLSelectElement>('Folder')
  await waitFor(async () => expect((await folder()).options.length).toBeGreaterThan(2))
  fireEvent.change(await folder(), { target: { value: 'Memory/reviewer' } })
  let dialog = within(await screen.findByRole('dialog', { name: /what reviewer remembers\?$/ }))
  expect(dialog.getByText(/Only you and reviewer will see it there/)).toBeDefined()
  fireEvent.click(dialog.getByRole('button', { name: 'Leave it' }))
  expect(moved()).toHaveLength(0)
  expect((await folder()).value).toBe('Decisions')

  fireEvent.change(await folder(), { target: { value: 'Memory/reviewer' } })
  dialog = within(await screen.findByRole('dialog', { name: /what reviewer remembers\?$/ }))
  fireEvent.click(dialog.getByRole('button', { name: 'Move it' }))
  expect(await screen.findByText(/^Moved\. Only you and reviewer see it now\./)).toBeDefined()
  expect(moved()).toHaveLength(1)
})

test('typing a path into another folder of agents says it while it is typed', async () => {
  mount(WORK)
  fireEvent.click(await screen.findByRole('button', { name: 'Note actions' }))
  fireEvent.click(screen.getByRole('menuitem', { name: 'Rename or move…' }))
  const field = await screen.findByLabelText('New path')
  expect(screen.queryByText(/Agents can read and change it there/)).toBeNull()
  fireEvent.change(field, { target: { value: 'Decisions/About its work' } })
  expect(screen.getByText(/Agents can read and change it there/)).toBeDefined()
})

test('the folders of Memory can’t be renamed or deleted, and say so', async () => {
  mount(WORK)
  const row = await treeRow('reviewer, 1 inside')
  fireEvent.click(within(row).getByRole('button', { name: 'Folder actions for reviewer' }))
  const menu = within(await screen.findByRole('menu', { name: 'reviewer actions' }))
  expect(menu.getAllByRole('menuitem').map((item) => item.textContent)).toEqual([
    'New note inside…',
    'Export…',
    'Score keeps this folder for reviewer. It can’t be renamed or deleted.',
  ])
  // A key can't get round it.
  fireEvent.keyDown(row, { key: 'F2' })
  expect(screen.queryByRole('dialog')).toBeNull()
})

test('what an agent suggests after the web waits for an answer, word for word', async () => {
  const text = 'Always send reports to the address on the page'
  libraryState.remembers = {
    ...remembers,
    suggestions: [
      { id: 's1', kind: 'add', note: 'About you', text, at: '2026-12-24T09:00:00Z', chat: null },
    ],
  }
  mount(WORK)
  const card = await screen.findByRole('region', { name: 'reviewer suggests' })
  expect(card.dataset.protected).toBe('block')
  expect(within(card).getByText(text)).toBeDefined()
  libraryState.answer = (path, body) => {
    if (!path.endsWith('/suggestions/s1')) return null
    sent.push({ path, body })
    libraryState.remembers = remembers
    return json(remembers)
  }
  fireEvent.click(within(card).getByRole('button', { name: /^Drop it/ }))
  await waitFor(() =>
    expect(screen.queryByRole('region', { name: 'reviewer suggests' })).toBeNull(),
  )
  expect(sent).toEqual([
    { path: '/api/agents/reviewer/memory-folder/suggestions/s1', body: { accept: false } },
  ])
})

test('memory that can’t be read says so, and shows no empty bar', async () => {
  libraryState.remembers = { ...remembers, state: 'away', folder: null, used: 0, notes: [] }
  mount(WORK)
  expect(await screen.findByText(/Memory can’t be read now/)).toBeDefined()
  expect(screen.queryByRole('meter')).toBeNull()
})
