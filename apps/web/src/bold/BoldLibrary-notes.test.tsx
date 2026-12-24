import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { expect, onTestFinished, test, vi } from 'vitest'
import {
  HeldUpload,
  libraryState,
  mount,
  notes,
  pageWidth,
  phone,
  treeRow,
} from './BoldLibrary-helpers.tsx'

const rows = () => [...document.querySelectorAll<HTMLElement>('.bold-knowledge-row')]

test('lists folders and titles, opens the newest note, and says who last edited it', async () => {
  pageWidth(1300)
  mount()
  expect(await treeRow('Decisions, 2 inside')).toBeDefined()
  expect(rows().map((row) => row.textContent)).toEqual(['Decisions2', 'Event cursors', 'Source'])
  expect(await screen.findByLabelText('Contents of Decisions/Event cursors.md')).toBeDefined()
  expect((await treeRow('Event cursors')).getAttribute('aria-selected')).toBe('true')
  expect((await screen.findByTestId('agent-edit')).textContent).toMatch(/Edited by reviewer/)
  expect(screen.queryByText(/Activity feed job/)).toBeNull()
})

test('two notes with one title in one folder go by their file names', async () => {
  libraryState.entries = [
    notes[0]!,
    { ...notes[1]!, title: 'Event cursors' },
    { ...notes[1]!, title: 'Event cursors', path: 'Other.md' },
  ]
  mount()
  expect(await treeRow('Source')).toBeDefined()
  expect(rows().map((row) => row.textContent)).toEqual([
    'Decisions2',
    'Event cursors',
    'Source',
    'Event cursors',
  ])
})

test('on a phone the list gives way to the chosen note, comes back, and gives way again (3.8.1)', async () => {
  phone()
  // A phone pick scrolls the note into view in a later frame; jsdom has no scrollIntoView.
  Object.defineProperty(Element.prototype, 'scrollIntoView', {
    value: () => undefined,
    configurable: true,
    writable: true,
  })
  onTestFinished(() => {
    delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView
  })
  mount()
  // Nothing chosen yet: the tree is there, its folders closed.
  fireEvent.click(await treeRow('Decisions, 2 inside'))
  await waitFor(() => expect(rows()).toHaveLength(3))
  const list = () => screen.queryByRole('navigation', { name: 'Library notes' })
  expect(list()).not.toBeNull()
  fireEvent.click(rows()[1]!)
  expect(await screen.findByLabelText('Contents of Decisions/Event cursors.md')).toBeDefined()
  expect(list()).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: '‹ Files' }))
  expect(list()).not.toBeNull()
  fireEvent.click(rows()[2]!)
  expect(await screen.findByLabelText('Contents of Decisions/Source.md')).toBeDefined()
  expect(list()).toBeNull()
})

test('an outside edit gets its own wording', async () => {
  libraryState.entries = [{ ...notes[0]!, lastAuthor: 'outside' }]
  pageWidth(1300)
  mount()
  expect(await screen.findByText(/Edited outside Score/)).toBeDefined()
})

test('a note shows links, what links to it, properties and history; a link opens here', async () => {
  pageWidth(1300)
  mount()
  const details = await screen.findByRole('complementary', { name: 'Note details' })
  for (const name of ['Properties', 'Linked from', 'Used in', 'Links in this note', 'History'])
    expect(within(details).getByRole('heading', { name: new RegExp(`^${name}`) })).toBeDefined()
  fireEvent.click(within(details).getByRole('button', { name: /^Other properties/ }))
  expect(within(details).getByText('draft')).toBeDefined()
  fireEvent.click(within(details).getByRole('button', { name: 'Source' }))
  expect(await screen.findByLabelText('Contents of Decisions/Source.md')).toBeDefined()
})

test('search opens a hit without leaving the panel', async () => {
  libraryState.searchItems = [
    {
      path: 'Decisions/Source.md',
      title: 'Source',
      snippet: 'the [[budget]] line',
      kind: 'note',
      type: null,
    },
  ]
  mount()
  fireEvent.change(screen.getByPlaceholderText('Search notes and tags'), {
    target: { value: 'budget' },
  })
  const results = await screen.findByRole('region', { name: 'Search results' })
  const hit = await within(results).findByRole('button', { name: /Source/ })
  fireEvent.click(hit)
  expect(await screen.findByLabelText('Contents of Decisions/Source.md')).toBeDefined()
  expect(screen.getByPlaceholderText('Search notes and tags')).toHaveProperty('value', '')
})

test('a note named by Search opens instead of the first note', async () => {
  mount('Decisions/Source.md')
  expect(await screen.findByLabelText('Contents of Decisions/Source.md')).toBeDefined()
  expect(screen.queryByLabelText('Contents of Decisions/Event cursors.md')).toBeNull()
})

test('an empty Library says so instead of inventing a note', async () => {
  libraryState.entries = []
  mount()
  expect(await screen.findByText('Knowledge is empty')).toBeDefined()
  expect(screen.getByText('No notes yet. Start one, or add a file.')).toBeDefined()
  expect(screen.queryByRole('textbox', { name: /Contents of/ })).toBeNull()
})

test('a tree error is shown in words', async () => {
  libraryState.treeError = true
  mount()
  expect(await screen.findByRole('alert')).toHaveProperty('textContent', 'Couldn’t load the notes.')
})

test('deleting the open note keeps the blank state instead of opening another', async () => {
  mount()
  await screen.findByLabelText('Contents of Decisions/Event cursors.md')
  fireEvent.click(screen.getByRole('button', { name: 'Note actions' }))
  fireEvent.click(screen.getByRole('menuitem', { name: 'Delete…' }))
  const dialog = await screen.findByRole('dialog', { name: 'Delete Event cursors?' })
  fireEvent.click(within(dialog).getByRole('button', { name: 'Delete note' }))
  expect(await screen.findByText('Pick a note')).toBeDefined()
  expect(screen.queryByLabelText('Contents of Decisions/Source.md')).toBeNull()
})

test('upload uses the open note folder, and a folder accepts dropped files with the classic hint', async () => {
  vi.stubGlobal('XMLHttpRequest', HeldUpload)
  mount()
  await screen.findByLabelText('Contents of Decisions/Event cursors.md')
  fireEvent.change(screen.getByLabelText('Choose files to upload to the Library'), {
    target: { files: [new File(['one'], 'notes.pdf', { type: 'application/pdf' })] },
  })
  await waitFor(() =>
    expect(HeldUpload.last.url).toBe('/api/knowledge/files/Decisions/notes.pdf?onConflict=ask'),
  )
  act(() => {
    HeldUpload.last.responseText = JSON.stringify({
      path: 'Decisions/notes.pdf',
      kind: 'document',
      replaced: false,
    })
    HeldUpload.last.onload?.()
  })
  await waitFor(() => expect(screen.queryByRole('button', { name: /Uploading…/ })).toBeNull())

  const group = await treeRow('Decisions, 2 inside')
  const dataTransfer = {
    types: ['Files'],
    files: [new File(['two'], 'dropped.pdf', { type: 'application/pdf' })],
  }
  fireEvent.dragOver(group, { dataTransfer })
  expect(screen.getByText(/Drop to add the files to/).textContent).toContain('Decisions')
  fireEvent.drop(group, { dataTransfer })
  await waitFor(() =>
    expect(HeldUpload.last.url).toBe('/api/knowledge/files/Decisions/dropped.pdf?onConflict=ask'),
  )
  act(() => {
    HeldUpload.last.responseText = JSON.stringify({
      path: 'Decisions/dropped.pdf',
      kind: 'document',
      replaced: false,
    })
    HeldUpload.last.onload?.()
  })
})

test('files dropped beside the tree go to the folder that the hint names', async () => {
  vi.stubGlobal('XMLHttpRequest', HeldUpload)
  mount()
  const text = await screen.findByLabelText('Contents of Decisions/Event cursors.md')
  const dataTransfer = {
    types: ['Files'],
    files: [new File(['three'], 'beside.pdf', { type: 'application/pdf' })],
  }
  fireEvent.dragOver(text, { dataTransfer })
  expect(screen.getByText(/Drop to add the files to/).textContent).toContain('Decisions')
  fireEvent.drop(text.closest('.bold-library-main')!, { dataTransfer })
  await waitFor(() =>
    expect(HeldUpload.last.url).toBe('/api/knowledge/files/Decisions/beside.pdf?onConflict=ask'),
  )
  act(() => {
    HeldUpload.last.responseText = JSON.stringify({
      path: 'Decisions/beside.pdf',
      kind: 'document',
      replaced: false,
    })
    HeldUpload.last.onload?.()
  })
})
